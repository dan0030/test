-- =====================================================================
-- 공동작업실 (여러 명이 함께 쓰는 작업실)
--  - 개인 작업실(items)과 완전히 분리된 표. 개인 기록 공간 사용량에 포함되지 않음
--  - 작업실 주인이 만든 참여 코드로 들어옴. 참여자끼리만 내용이 보임
--  - 글: 공개(참여자 모두) / 비공개(쓴 사람만) / 비밀번호(비밀번호를 아는 참여자만)
--        편집: 쓴 사람만 / 참여자 모두 (버전 번호로 동시 편집 충돌 확인)
--  - 다같이 쓰는 마감 트래커, 날짜별 투두리스트, 참여자 채팅
--  - 표는 RLS 강제 + 정책 없음 → 브라우저에서 직접 읽기/쓰기 불가, 아래 함수로만
--  - 참여자에게는 로그인 아이디·이메일을 보여주지 않고 '작업실 닉네임'만 보여줌
-- =====================================================================

create table if not exists public.rooms (
  id         text primary key check (id ~ '^[A-Za-z0-9]{8}$'),
  name       text not null check (char_length(name) between 1 and 40),
  descr      text not null default '' check (char_length(descr) <= 300),
  color      text not null default '' check (color ~ '^(#[0-9a-fA-F]{6})?$'),
  owner      uuid not null references auth.users(id) on delete cascade,
  join_code  text not null unique check (join_code ~ '^[A-Za-z0-9]{8}$'),
  join_open  boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.room_members (
  room_id   text not null references public.rooms(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  role      text not null default 'member' check (role in ('owner', 'member')),
  nick      text not null check (char_length(nick) between 1 and 20),
  joined_at timestamptz not null default now(),
  last_read bigint not null default 0,
  primary key (room_id, user_id)
);
create index if not exists room_members_user on public.room_members (user_id);

create table if not exists public.room_posts (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  author     uuid references auth.users(id) on delete set null,
  title      text not null default '' check (char_length(title) <= 200),
  html       text not null default '' check (octet_length(html) <= 512 * 1024),
  chars      int  not null default 0,
  visibility text not null default 'public' check (visibility in ('public', 'private', 'password')),
  pw_hash    text,
  edit_mode  text not null default 'author' check (edit_mode in ('author', 'members')),
  version    int  not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index if not exists room_posts_room on public.room_posts (room_id, updated_at desc);

create table if not exists public.room_deadlines (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 120),
  due        date not null,
  note       text not null default '' check (char_length(note) <= 300),
  done       boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists room_deadlines_room on public.room_deadlines (room_id, due);

create table if not exists public.room_todos (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        date not null,
  body       text not null check (char_length(body) between 1 and 200),
  done       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists room_todos_room_day on public.room_todos (room_id, day);

create table if not exists public.room_chat (
  id         bigserial primary key,
  room_id    text not null references public.rooms(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete set null,
  body       text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists room_chat_room on public.room_chat (room_id, id desc);
create index if not exists room_chat_user_time on public.room_chat (user_id, created_at desc);

-- 비밀번호 글: 틀린 비밀번호 시도 기록 (무차별 대입 막기)
create table if not exists public.room_pw_tries (
  user_id uuid not null references auth.users(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists room_pw_tries_user on public.room_pw_tries (user_id, at desc);

do $$ declare t text; begin
  foreach t in array array['rooms', 'room_members', 'room_posts', 'room_deadlines', 'room_todos', 'room_chat', 'room_pw_tries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;
revoke all on sequence public.room_chat_id_seq from public, anon, authenticated;

-- ---------- 내부 도우미 ----------
-- 지금 로그인한 사람의 이 작업실 역할 (참여 안 했으면 null)
create or replace function public.onote_room_role(p_room text)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.room_members where room_id = p_room and user_id = (select auth.uid());
$$;
revoke all on function public.onote_room_role(text) from public, anon, authenticated;

create or replace function public.onote_room_need(p_room text, p_owner boolean default false)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r text;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  r := public.onote_room_role(p_room);
  if r is null then raise exception 'room_not_member'; end if;
  if p_owner and r <> 'owner' then raise exception 'room_owner_only'; end if;
  return uid;
end; $$;
revoke all on function public.onote_room_need(text, boolean) from public, anon, authenticated;

create or replace function public.onote_room_nick(p_room text, p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select nick from public.room_members where room_id = p_room and user_id = p_user), '나간 참여자');
$$;
revoke all on function public.onote_room_nick(text, uuid) from public, anon, authenticated;

create or replace function public.onote_room_default_nick()
returns text language sql stable security definer set search_path = '' as $$
  select left(coalesce(nullif(trim(display_name), ''), '참여자'), 20) from public.profiles where id = (select auth.uid());
$$;
revoke all on function public.onote_room_default_nick() from public, anon, authenticated;

-- 이 사람이 이 글을 읽을 수 있는지: 'ok' / 'private' / 'need'(비밀번호 필요) / 'wrong'(틀림) / 'wait'(너무 많이 틀림)
-- 틀린 시도 기록이 되돌려지지 않도록, 이 함수와 부르는 함수는 오류를 내지 않고 결과를 돌려줌
create or replace function public.onote_room_pw_ok(p public.room_posts, p_pw text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if p.author = uid or p.visibility = 'public' then return 'ok'; end if;
  if p.visibility = 'private' then return 'private'; end if;
  if p_pw is null or p_pw = '' then return 'need'; end if;
  if (select count(*) from public.room_pw_tries where user_id = uid and at > now() - interval '10 minutes') >= 10 then return 'wait'; end if;
  if p.pw_hash is not null and extensions.crypt(p_pw, p.pw_hash) = p.pw_hash then return 'ok'; end if;
  insert into public.room_pw_tries (user_id) values (uid);
  delete from public.room_pw_tries where at < now() - interval '1 day';
  return 'wrong';
end; $$;
revoke all on function public.onote_room_pw_ok(public.room_posts, text) from public, anon, authenticated;

-- ---------- 작업실 ----------
create or replace function public.room_create(p_name text, p_descr text default '', p_color text default '', p_nick text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); rid text; code text;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if (select count(*) from public.rooms where owner = uid) >= 5 then raise exception 'room_own_limit'; end if;
  if (select count(*) from public.room_members where user_id = uid) >= 20 then raise exception 'room_join_limit'; end if;
  loop rid := public.onote_short_id(); exit when not exists (select 1 from public.rooms where id = rid); end loop;
  loop code := public.onote_short_id(); exit when not exists (select 1 from public.rooms where join_code = code); end loop;
  insert into public.rooms (id, name, descr, color, owner, join_code)
    values (rid, left(trim(p_name), 40), left(coalesce(p_descr, ''), 300), coalesce(p_color, ''), uid, code);
  insert into public.room_members (room_id, user_id, role, nick)
    values (rid, uid, 'owner', left(coalesce(nullif(trim(p_nick), ''), public.onote_room_default_nick(), '참여자'), 20));
  return rid;
end; $$;

create or replace function public.room_join(p_code text, p_nick text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.rooms;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select * into r from public.rooms where join_code = trim(p_code);
  if r.id is null or not r.join_open then raise exception 'room_bad_code'; end if;
  if exists (select 1 from public.room_members where room_id = r.id and user_id = uid) then return r.id; end if;
  if (select count(*) from public.room_members where user_id = uid) >= 20 then raise exception 'room_join_limit'; end if;
  if (select count(*) from public.room_members where room_id = r.id) >= 30 then raise exception 'room_full'; end if;
  insert into public.room_members (room_id, user_id, role, nick, last_read)
    values (r.id, uid, 'member', left(coalesce(nullif(trim(p_nick), ''), public.onote_room_default_nick(), '참여자'), 20),
            coalesce((select max(id) from public.room_chat where room_id = r.id), 0));
  return r.id;
end; $$;

create or replace function public.my_rooms()
returns json language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.joined_at desc), '[]'::json) from (
    select r.id, r.name, r.descr, r.color, m.role, m.joined_at,
      (select count(*) from public.room_members mm where mm.room_id = r.id) as members,
      (select count(*) from public.room_chat c where c.room_id = r.id and c.id > m.last_read and c.user_id is distinct from m.user_id) as unread,
      (select count(*) from public.room_deadlines d where d.room_id = r.id and not d.done and d.due <= current_date + 7) as soon
    from public.room_members m join public.rooms r on r.id = m.room_id
    where m.user_id = (select auth.uid())
  ) x;
$$;

create or replace function public.room_get(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); r public.rooms; me public.room_members;
begin
  select * into r from public.rooms where id = p_room;
  select * into me from public.room_members where room_id = p_room and user_id = uid;
  return json_build_object(
    'id', r.id, 'name', r.name, 'descr', r.descr, 'color', r.color, 'created_at', r.created_at,
    'role', me.role, 'nick', me.nick, 'me', uid,
    'join_code', case when me.role = 'owner' then r.join_code end,
    'join_open', r.join_open,
    'members', (select coalesce(json_agg(json_build_object('id', m.user_id, 'nick', m.nick, 'role', m.role, 'joined_at', m.joined_at, 'me', m.user_id = uid) order by m.role desc, m.joined_at), '[]'::json)
                from public.room_members m where m.room_id = p_room));
end; $$;

create or replace function public.room_update(p_room text, p_name text, p_descr text, p_color text, p_join_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_room_need(p_room, true);
  update public.rooms set name = left(trim(p_name), 40), descr = left(coalesce(p_descr, ''), 300), color = coalesce(p_color, ''), join_open = coalesce(p_join_open, true)
   where id = p_room;
end; $$;

create or replace function public.room_set_nick(p_room text, p_nick text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  if coalesce(trim(p_nick), '') = '' then raise exception 'room_bad_nick'; end if;
  update public.room_members set nick = left(trim(p_nick), 20) where room_id = p_room and user_id = uid;
end; $$;

create or replace function public.room_new_code(p_room text)
returns text language plpgsql security definer set search_path = '' as $$
declare code text;
begin
  perform public.onote_room_need(p_room, true);
  loop code := public.onote_short_id(); exit when not exists (select 1 from public.rooms where join_code = code); end loop;
  update public.rooms set join_code = code where id = p_room;
  return code;
end; $$;

create or replace function public.room_kick(p_room text, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room, true);
begin
  if p_user = uid then raise exception 'room_owner_cannot_leave'; end if;
  delete from public.room_todos where room_id = p_room and user_id = p_user;
  delete from public.room_members where room_id = p_room and user_id = p_user;
end; $$;

-- 나가기: 내 투두는 지우고, 내 비공개 글도 지움 (다른 사람은 원래 못 보던 글이라 남길 이유가 없음)
create or replace function public.room_leave(p_room text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  if public.onote_room_role(p_room) = 'owner' then raise exception 'room_owner_cannot_leave'; end if;
  delete from public.room_todos where room_id = p_room and user_id = uid;
  delete from public.room_posts where room_id = p_room and author = uid and visibility = 'private';
  delete from public.room_members where room_id = p_room and user_id = uid;
end; $$;

create or replace function public.room_delete(p_room text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_room_need(p_room, true);
  delete from public.rooms where id = p_room;
end; $$;

-- ---------- 글 ----------
-- 목록: 남의 비공개 글은 빼고, 비밀번호 글은 제목만 (내용 없음)
create or replace function public.room_posts(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'visibility', p.visibility, 'edit_mode', p.edit_mode, 'chars', p.chars,
      'mine', p.author = uid, 'author', public.onote_room_nick(p_room, p.author),
      'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p_room, p.updated_by), 'created_at', p.created_at,
      'can_edit', p.author = uid or p.edit_mode = 'members')
    order by p.updated_at desc), '[]'::json)
    from public.room_posts p where p.room_id = p_room and (p.visibility <> 'private' or p.author = uid));
end; $$;

create or replace function public.room_post_get(p_post uuid, p_pw text default null)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid; p public.room_posts; st text;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  uid := public.onote_room_need(p.room_id);
  st := public.onote_room_pw_ok(p, p_pw);
  if st = 'private' then raise exception 'room_post_not_found'; end if;
  if st <> 'ok' then
    return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'locked', st, 'author', public.onote_room_nick(p.room_id, p.author), 'visibility', p.visibility);
  end if;
  return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'html', p.html, 'visibility', p.visibility,
    'edit_mode', p.edit_mode, 'version', p.version, 'mine', p.author = uid, 'author', public.onote_room_nick(p.room_id, p.author),
    'can_edit', p.author = uid or p.edit_mode = 'members', 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- 새 글(p_post null) 또는 고치기. p_version이 지금 버전과 다르면 'room_conflict' (p_force면 덮어씀)
create or replace function public.room_post_save(p_room text, p_post uuid, p_title text, p_html text, p_chars int,
  p_version int default null, p_pw text default null, p_force boolean default false)
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); p public.room_posts; total bigint; nid uuid; st text;
begin
  if octet_length(coalesce(p_html, '')) > 512 * 1024 then raise exception 'room_post_too_big'; end if;
  if p_post is null then
    if (select count(*) from public.room_posts where room_id = p_room) >= 1000 then raise exception 'room_post_limit'; end if;
    select coalesce(sum(octet_length(html)), 0) into total from public.room_posts where room_id = p_room;
    if total + octet_length(coalesce(p_html, '')) > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
    insert into public.room_posts (room_id, author, title, html, chars, updated_by)
      values (p_room, uid, left(coalesce(p_title, ''), 200), coalesce(p_html, ''), greatest(0, coalesce(p_chars, 0)), uid)
      returning id into nid;
    return json_build_object('id', nid, 'version', 1);
  end if;
  select * into p from public.room_posts where id = p_post and room_id = p_room for update;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  if p.author is distinct from uid then
    if p.edit_mode <> 'members' or p.visibility = 'private' then raise exception 'room_no_edit'; end if;
    st := public.onote_room_pw_ok(p, p_pw);
    if st in ('need', 'wrong', 'wait') then return json_build_object('error', st); end if;
    if st <> 'ok' then raise exception 'room_no_edit'; end if;
  end if;
  if not p_force and p_version is not null and p_version <> p.version then raise exception 'room_conflict'; end if;
  select coalesce(sum(octet_length(html)), 0) into total from public.room_posts where room_id = p_room and id <> p.id;
  if total + octet_length(coalesce(p_html, '')) > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
  update public.room_posts set title = left(coalesce(p_title, ''), 200), html = coalesce(p_html, ''), chars = greatest(0, coalesce(p_chars, 0)),
    version = p.version + 1, updated_at = now(), updated_by = uid where id = p.id;
  return json_build_object('id', p.id, 'version', p.version + 1);
end; $$;

-- 공개 범위·편집 권한: 쓴 사람만
create or replace function public.room_post_settings(p_post uuid, p_visibility text, p_edit_mode text, p_password text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null or p.author is distinct from uid then raise exception 'room_no_edit'; end if;
  perform public.onote_room_need(p.room_id);
  if p_visibility not in ('public', 'private', 'password') or p_edit_mode not in ('author', 'members') then raise exception 'room_bad_value'; end if;
  if p_visibility = 'password' and coalesce(p_password, '') = '' and p.pw_hash is null then raise exception 'room_need_password'; end if;
  if p_password is not null and p_password <> '' and char_length(p_password) not between 4 and 64 then raise exception 'room_bad_password'; end if;
  update public.room_posts set visibility = p_visibility, edit_mode = p_edit_mode,
    pw_hash = case when p_visibility <> 'password' then null
                   when coalesce(p_password, '') <> '' then extensions.crypt(p_password, extensions.gen_salt('bf', 8))
                   else pw_hash end
   where id = p.id;
end; $$;

-- 지우기: 쓴 사람 또는 작업실 주인
create or replace function public.room_post_delete(p_post uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null then return; end if;
  perform public.onote_room_need(p.room_id);
  if p.author is distinct from uid and public.onote_room_role(p.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  delete from public.room_posts where id = p.id;
end; $$;

-- ---------- 마감 트래커 (참여자 모두 추가·수정·완료, 지우기는 만든 사람·주인) ----------
create or replace function public.room_deadlines(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object('id', d.id, 'title', d.title, 'due', d.due, 'note', d.note, 'done', d.done,
      'by', public.onote_room_nick(p_room, d.created_by), 'mine', d.created_by = uid, 'done_at', d.done_at) order by d.done, d.due, d.created_at), '[]'::json)
    from public.room_deadlines d where d.room_id = p_room);
end; $$;

create or replace function public.room_deadline_save(p_room text, p_id uuid, p_title text, p_due date, p_note text, p_done boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); nid uuid;
begin
  if p_id is null then
    if (select count(*) from public.room_deadlines where room_id = p_room) >= 300 then raise exception 'room_deadline_limit'; end if;
    insert into public.room_deadlines (room_id, title, due, note, done, created_by, done_at)
      values (p_room, left(trim(p_title), 120), p_due, left(coalesce(p_note, ''), 300), coalesce(p_done, false), uid, case when p_done then now() end)
      returning id into nid;
    return nid;
  end if;
  update public.room_deadlines set title = left(trim(p_title), 120), due = p_due, note = left(coalesce(p_note, ''), 300),
    done_at = case when coalesce(p_done, false) and not done then now() when not coalesce(p_done, false) then null else done_at end,
    done = coalesce(p_done, false)
   where id = p_id and room_id = p_room;
  return p_id;
end; $$;

create or replace function public.room_deadline_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.room_deadlines;
begin
  select * into d from public.room_deadlines where id = p_id;
  if d.id is null then return; end if;
  perform public.onote_room_need(d.room_id);
  if d.created_by is distinct from auth.uid() and public.onote_room_role(d.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  delete from public.room_deadlines where id = p_id;
end; $$;

-- ---------- 매일 투두 (모두의 투두를 함께 보고, 내 것만 고침) ----------
create or replace function public.room_todos(p_room text, p_day date)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object('id', t.id, 'body', t.body, 'done', t.done, 'user', t.user_id,
      'nick', public.onote_room_nick(p_room, t.user_id), 'mine', t.user_id = uid) order by t.created_at), '[]'::json)
    from public.room_todos t where t.room_id = p_room and t.day = p_day);
end; $$;

create or replace function public.room_todo_add(p_room text, p_day date, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); nid uuid;
begin
  if (select count(*) from public.room_todos where room_id = p_room and user_id = uid and day = p_day) >= 50 then raise exception 'room_todo_limit'; end if;
  insert into public.room_todos (room_id, user_id, day, body) values (p_room, uid, p_day, left(trim(p_body), 200)) returning id into nid;
  -- 오래된 투두 정리 (1년 지난 것)
  delete from public.room_todos where room_id = p_room and day < current_date - 366;
  return nid;
end; $$;

create or replace function public.room_todo_set(p_id uuid, p_body text, p_done boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.room_todos set body = coalesce(left(nullif(trim(p_body), ''), 200), body), done = coalesce(p_done, done)
   where id = p_id and user_id = auth.uid();
end; $$;

create or replace function public.room_todo_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_todos where id = p_id and user_id = auth.uid();
end; $$;

-- ---------- 채팅 ----------
-- p_after 다음 메시지들 (p_after가 0이면 최근 50개). 읽은 위치도 함께 기록
create or replace function public.room_chat_since(p_room text, p_after bigint default 0)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); out json; mx bigint;
begin
  select coalesce(json_agg(json_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'nick', public.onote_room_nick(p_room, c.user_id),
      'mine', c.user_id = uid, 'user', c.user_id) order by c.id), '[]'::json), max(c.id)
    into out, mx
    from (select * from public.room_chat where room_id = p_room and id > coalesce(p_after, 0)
           order by case when coalesce(p_after, 0) = 0 then -id else id end limit case when coalesce(p_after, 0) = 0 then 50 else 200 end) c;
  if mx is not null then update public.room_members set last_read = greatest(last_read, mx) where room_id = p_room and user_id = uid; end if;
  return out;
end; $$;

create or replace function public.room_chat_before(p_room text, p_before bigint)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'nick', public.onote_room_nick(p_room, c.user_id),
      'mine', c.user_id = uid, 'user', c.user_id) order by c.id), '[]'::json)
    from (select * from public.room_chat where room_id = p_room and id < p_before order by id desc limit 50) c);
end; $$;

create or replace function public.room_chat_send(p_room text, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); nid bigint;
begin
  if coalesce(trim(p_body), '') = '' then raise exception 'room_chat_empty'; end if;
  if (select count(*) from public.room_chat where user_id = uid and created_at > now() - interval '30 seconds') >= 15 then raise exception 'room_chat_slow'; end if;
  insert into public.room_chat (room_id, user_id, body) values (p_room, uid, left(trim(p_body), 1000)) returning id into nid;
  update public.room_members set last_read = greatest(last_read, nid) where room_id = p_room and user_id = uid;
  -- 작업실마다 최근 3000개만 보관
  if nid % 50 = 0 then
    delete from public.room_chat where room_id = p_room and id < (select id from public.room_chat where room_id = p_room order by id desc offset 2999 limit 1);
  end if;
  return nid;
end; $$;

create or replace function public.room_chat_delete(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.room_chat;
begin
  select * into c from public.room_chat where id = p_id;
  if c.id is null then return; end if;
  perform public.onote_room_need(c.room_id);
  if c.user_id is distinct from auth.uid() and public.onote_room_role(c.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  delete from public.room_chat where id = p_id;
end; $$;

-- ---------- 권한: 로그인한 사람만 함수 실행 ----------
do $$ declare f text; begin
  foreach f in array array[
    'room_create(text,text,text,text)', 'room_join(text,text)', 'my_rooms()', 'room_get(text)',
    'room_update(text,text,text,text,boolean)', 'room_set_nick(text,text)', 'room_new_code(text)', 'room_kick(text,uuid)',
    'room_leave(text)', 'room_delete(text)', 'room_posts(text)', 'room_post_get(uuid,text)',
    'room_post_save(text,uuid,text,text,int,int,text,boolean)', 'room_post_settings(uuid,text,text,text)', 'room_post_delete(uuid)',
    'room_deadlines(text)', 'room_deadline_save(text,uuid,text,date,text,boolean)', 'room_deadline_delete(uuid)',
    'room_todos(text,date)', 'room_todo_add(text,date,text)', 'room_todo_set(uuid,text,boolean)', 'room_todo_delete(uuid)',
    'room_chat_since(text,bigint)', 'room_chat_before(text,bigint)', 'room_chat_send(text,text)', 'room_chat_delete(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
