-- =====================================================================
-- 공동작업실 + 페어 폴더 기능 / 개인 작업실 글 불러오기
--  (migration_rooms.sql 다음에 실행. 여러 번 실행해도 안전)
--  1) 작업실 글에 '종류'(글·캐릭터·세계관·연성·플롯·썰·메모)와 '불러온 글' 표시
--  2) 개인 작업실 글을 작업실로 복사해 오는 함수 (원본은 그대로, 복사본만 작업실에 저장)
--  3) 작업실마다 페어 폴더 자료 하나 (페어틀 · 멤버 · 사진 · 커미션) — 참여자 모두 함께 고침
--  4) 작업실 사진 저장소 'room-img' (작업실 참여자만 보기·올리기·지우기, 작업실당 50MB)
--  5) 채팅을 '전체 채팅'과 '1:1 채팅'으로 나눔. 1:1 메시지는 보낸 사람·받는 사람 둘만 읽을 수 있음
--     (표는 그대로 RLS 강제 + 정책 없음 → 브라우저가 직접 못 읽고, 아래 함수가 두 사람인지 확인한 뒤에만 돌려줌.
--      작업실 주인도 남의 1:1 대화는 볼 수 없음)
-- =====================================================================

-- ---------- 1) 글 종류 ----------
alter table public.room_posts add column if not exists kind text not null default 'post';
alter table public.room_posts add column if not exists imported boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'room_posts_kind_check') then
    alter table public.room_posts add constraint room_posts_kind_check
      check (kind in ('post', 'character', 'world', 'story', 'plot', 'ssul', 'memo'));
  end if;
end $$;

-- 목록 (종류·불러온 글 표시 추가)
create or replace function public.room_posts(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'visibility', p.visibility, 'edit_mode', p.edit_mode, 'chars', p.chars,
      'kind', p.kind, 'imported', p.imported,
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
    return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'locked', st, 'author', public.onote_room_nick(p.room_id, p.author), 'visibility', p.visibility, 'kind', p.kind);
  end if;
  return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'html', p.html, 'visibility', p.visibility,
    'edit_mode', p.edit_mode, 'version', p.version, 'mine', p.author = uid, 'author', public.onote_room_nick(p.room_id, p.author),
    'kind', p.kind, 'imported', p.imported,
    'can_edit', p.author = uid or p.edit_mode = 'members', 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- 종류 바꾸기: 쓴 사람만
create or replace function public.room_post_kind(p_post uuid, p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null or p.author is distinct from uid then raise exception 'room_no_edit'; end if;
  perform public.onote_room_need(p.room_id);
  if p_kind not in ('post', 'character', 'world', 'story', 'plot', 'ssul', 'memo') then raise exception 'room_bad_value'; end if;
  update public.room_posts set kind = p_kind where id = p.id;
end; $$;

-- ---------- 2) 개인 작업실 글 불러오기 (복사본 만들기) ----------
-- 브라우저가 내 개인 글을 작업실 글 형식으로 바꿔 보내면, 그 복사본만 작업실에 저장
-- 처음 공개 범위는 불러올 때 고름 (공개 / 비공개). 개인 작업실의 다른 글은 전혀 보이지 않음
create or replace function public.room_post_import(p_room text, p_kind text, p_title text, p_html text, p_chars int, p_visibility text default 'private')
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); total bigint; nid uuid;
begin
  if p_kind not in ('post', 'character', 'world', 'story', 'plot', 'ssul', 'memo') or p_visibility not in ('public', 'private') then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_html, '')) > 512 * 1024 then raise exception 'room_post_too_big'; end if;
  if (select count(*) from public.room_posts where room_id = p_room) >= 1000 then raise exception 'room_post_limit'; end if;
  select coalesce(sum(octet_length(html)), 0) into total from public.room_posts where room_id = p_room;
  if total + octet_length(coalesce(p_html, '')) > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
  insert into public.room_posts (room_id, author, title, html, chars, updated_by, kind, imported, visibility)
    values (p_room, uid, left(coalesce(p_title, ''), 200), coalesce(p_html, ''), greatest(0, coalesce(p_chars, 0)), uid, p_kind, true, p_visibility)
    returning id into nid;
  return json_build_object('id', nid, 'version', 1);
end; $$;

-- ---------- 3) 작업실 페어 폴더 자료 ----------
create table if not exists public.room_folder (
  room_id    text primary key references public.rooms(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 2 * 1024 * 1024),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.room_folder enable row level security;
alter table public.room_folder force row level security;
revoke all on public.room_folder from public, anon, authenticated;

create or replace function public.room_folder_get(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); f public.room_folder;
begin
  select * into f from public.room_folder where room_id = p_room;
  return json_build_object('data', coalesce(f.data, '{}'::jsonb), 'updated_at', f.updated_at,
    'updated_by', case when f.updated_by is null then null else public.onote_room_nick(p_room, f.updated_by) end);
end; $$;

-- 한 항목만 바꿈 (다른 참여자가 다른 탭을 고쳐도 서로 덮어쓰지 않게)
create or replace function public.room_folder_set(p_room text, p_key text, p_value jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); t timestamptz := now();
begin
  if p_key not in ('members', 'pairtle', 'faces', 'intros', 'pairImage', 'photos', 'wishes') then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_value, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  insert into public.room_folder (room_id, data, updated_at, updated_by)
    values (p_room, jsonb_build_object(p_key, p_value), t, uid)
  on conflict (room_id) do update set data = public.room_folder.data || jsonb_build_object(p_key, p_value), updated_at = t, updated_by = uid;
  return t;
exception when check_violation then raise exception 'room_folder_too_big';
end; $$;

-- ---------- 4) 작업실 사진 저장소 ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-img', 'room-img', false, 1572864, array['image/webp', 'image/jpeg', 'image/png', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 저장소 규칙에서 쓰는 확인 함수 (내가 그 작업실 참여자인지만 알려줌)
create or replace function public.onote_room_member(p_room text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members where room_id = p_room and user_id = (select auth.uid()));
$$;
revoke all on function public.onote_room_member(text) from public, anon;
grant execute on function public.onote_room_member(text) to authenticated;

-- 올리기 허용: 참여자 + 작업실 사진 50MB 이하
create or replace function public.onote_room_can_upload(p_room text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.onote_room_member(p_room)
     and (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
           where o.bucket_id = 'room-img' and (storage.foldername(o.name))[1] = p_room) < 50 * 1024 * 1024;
$$;
revoke all on function public.onote_room_can_upload(text) from public, anon;
grant execute on function public.onote_room_can_upload(text) to authenticated;

drop policy if exists "room_img_select" on storage.objects;
drop policy if exists "room_img_insert" on storage.objects;
drop policy if exists "room_img_delete" on storage.objects;
create policy "room_img_select" on storage.objects for select to authenticated
  using (bucket_id = 'room-img' and public.onote_room_member((storage.foldername(name))[1]));
create policy "room_img_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'room-img' and public.onote_room_can_upload((storage.foldername(name))[1]));
create policy "room_img_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'room-img' and public.onote_room_member((storage.foldername(name))[1]));

-- 작업실 사진 사용량 (참여자만)
create or replace function public.room_img_used(p_room text)
returns bigint language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.onote_room_need(p_room);
  return (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
           where o.bucket_id = 'room-img' and (storage.foldername(o.name))[1] = p_room);
end; $$;

-- ---------- 5) 전체 채팅 / 1:1 채팅 ----------
alter table public.room_chat add column if not exists to_user uuid references auth.users(id) on delete cascade;
create index if not exists room_chat_dm on public.room_chat (room_id, to_user, user_id, id) where to_user is not null;

-- 1:1 대화방마다 내가 어디까지 읽었는지
create table if not exists public.room_dm_read (
  room_id   text not null references public.rooms(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  peer      uuid not null references auth.users(id) on delete cascade,
  last_read bigint not null default 0,
  primary key (room_id, user_id, peer)
);
alter table public.room_dm_read enable row level security;
alter table public.room_dm_read force row level security;
revoke all on public.room_dm_read from public, anon, authenticated;

-- 이 메시지를 지금 사람이 볼 수 있는지 (전체 채팅이거나, 1:1의 당사자)
create or replace function public.onote_room_chat_pick(c public.room_chat, uid uuid, p_peer uuid)
returns boolean language sql immutable set search_path = '' as $$
  select case when p_peer is null then c.to_user is null
              else (c.user_id = uid and c.to_user = p_peer) or (c.user_id = p_peer and c.to_user = uid) end;
$$;
revoke all on function public.onote_room_chat_pick(public.room_chat, uuid, uuid) from public, anon, authenticated;

create or replace function public.onote_room_mark_read(p_room text, uid uuid, p_peer uuid, mx bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if mx is null then return; end if;
  if p_peer is null then
    update public.room_members set last_read = greatest(last_read, mx) where room_id = p_room and user_id = uid;
  else
    insert into public.room_dm_read (room_id, user_id, peer, last_read) values (p_room, uid, p_peer, mx)
    on conflict (room_id, user_id, peer) do update set last_read = greatest(public.room_dm_read.last_read, mx);
  end if;
end; $$;
revoke all on function public.onote_room_mark_read(text, uuid, uuid, bigint) from public, anon, authenticated;

drop function if exists public.room_chat_since(text, bigint);
drop function if exists public.room_chat_before(text, bigint);
drop function if exists public.room_chat_send(text, text);

-- p_peer 없음 = 전체 채팅, p_peer 있음 = 그 사람과의 1:1 채팅
create or replace function public.room_chat_since(p_room text, p_after bigint default 0, p_peer uuid default null)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); out json; mx bigint;
begin
  select coalesce(json_agg(json_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'nick', public.onote_room_nick(p_room, c.user_id),
      'mine', c.user_id = uid, 'user', c.user_id) order by c.id), '[]'::json), max(c.id)
    into out, mx
    from (select * from public.room_chat x where x.room_id = p_room and x.id > coalesce(p_after, 0) and public.onote_room_chat_pick(x, uid, p_peer)
           order by case when coalesce(p_after, 0) = 0 then -x.id else x.id end limit case when coalesce(p_after, 0) = 0 then 50 else 200 end) c;
  perform public.onote_room_mark_read(p_room, uid, p_peer, mx);
  return out;
end; $$;

create or replace function public.room_chat_before(p_room text, p_before bigint, p_peer uuid default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'nick', public.onote_room_nick(p_room, c.user_id),
      'mine', c.user_id = uid, 'user', c.user_id) order by c.id), '[]'::json)
    from (select * from public.room_chat x where x.room_id = p_room and x.id < p_before and public.onote_room_chat_pick(x, uid, p_peer)
           order by x.id desc limit 50) c);
end; $$;

create or replace function public.room_chat_send(p_room text, p_body text, p_to uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); nid bigint;
begin
  if coalesce(trim(p_body), '') = '' then raise exception 'room_chat_empty'; end if;
  if p_to is not null and (p_to = uid or not exists (select 1 from public.room_members where room_id = p_room and user_id = p_to)) then raise exception 'room_chat_no_peer'; end if;
  if (select count(*) from public.room_chat where user_id = uid and created_at > now() - interval '30 seconds') >= 15 then raise exception 'room_chat_slow'; end if;
  insert into public.room_chat (room_id, user_id, body, to_user) values (p_room, uid, left(trim(p_body), 1000), p_to) returning id into nid;
  perform public.onote_room_mark_read(p_room, uid, p_to, nid);
  -- 작업실마다 최근 3000개만 보관 (전체·1:1 합쳐서)
  if nid % 50 = 0 then
    delete from public.room_chat where room_id = p_room and id < (select id from public.room_chat where room_id = p_room order by id desc offset 2999 limit 1);
  end if;
  return nid;
end; $$;

-- 지우기: 내가 보낸 메시지 / 전체 채팅은 작업실 주인도 (1:1 메시지는 보낸 사람만)
create or replace function public.room_chat_delete(p_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.room_chat;
begin
  select * into c from public.room_chat where id = p_id;
  if c.id is null then return; end if;
  perform public.onote_room_need(c.room_id);
  if c.user_id is distinct from auth.uid() and (c.to_user is not null or public.onote_room_role(c.room_id) <> 'owner') then raise exception 'room_no_edit'; end if;
  delete from public.room_chat where id = p_id;
end; $$;

-- 1:1 채팅 상대 목록 (참여자 + 예전에 대화한 나간 참여자), 안 읽은 수
create or replace function public.room_dm_list(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(x order by x.last_at desc nulls last, x.nick), '[]'::json) from (
    select pe.peer as id, public.onote_room_nick(p_room, pe.peer) as nick,
      exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = pe.peer) as member,
      (select count(*) from public.room_chat c where c.room_id = p_room and c.user_id = pe.peer and c.to_user = uid
         and c.id > coalesce((select r.last_read from public.room_dm_read r where r.room_id = p_room and r.user_id = uid and r.peer = pe.peer), 0)) as unread,
      (select max(c.created_at) from public.room_chat c where c.room_id = p_room
         and ((c.user_id = uid and c.to_user = pe.peer) or (c.user_id = pe.peer and c.to_user = uid))) as last_at
    from (
      select m.user_id as peer from public.room_members m where m.room_id = p_room and m.user_id <> uid
      union
      select case when c.user_id = uid then c.to_user else c.user_id end from public.room_chat c
       where c.room_id = p_room and c.to_user is not null and (c.user_id = uid or c.to_user = uid) and c.user_id is not null
    ) pe where pe.peer is not null
  ) x);
end; $$;

-- 작업실 목록의 안 읽은 수: 전체 채팅 + 나에게 온 1:1
create or replace function public.my_rooms()
returns json language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(x order by x.joined_at desc), '[]'::json) from (
    select r.id, r.name, r.descr, r.color, m.role, m.joined_at,
      (select count(*) from public.room_members mm where mm.room_id = r.id) as members,
      (select count(*) from public.room_chat c where c.room_id = r.id and c.to_user is null and c.id > m.last_read and c.user_id is distinct from m.user_id)
      + (select count(*) from public.room_chat c where c.room_id = r.id and c.to_user = m.user_id
           and c.id > coalesce((select d.last_read from public.room_dm_read d where d.room_id = r.id and d.user_id = m.user_id and d.peer = c.user_id), 0)) as unread,
      (select count(*) from public.room_deadlines d where d.room_id = r.id and not d.done and d.due <= current_date + 7) as soon
    from public.room_members m join public.rooms r on r.id = m.room_id
    where m.user_id = (select auth.uid())
  ) x;
$$;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array[
    'room_posts(text)', 'room_post_get(uuid,text)', 'room_post_kind(uuid,text)',
    'room_post_import(text,text,text,text,int,text)', 'room_folder_get(text)', 'room_folder_set(text,text,jsonb)',
    'room_img_used(text)', 'room_chat_since(text,bigint,uuid)', 'room_chat_before(text,bigint,uuid)',
    'room_chat_send(text,text,uuid)', 'room_chat_delete(bigint)', 'room_dm_list(text)', 'my_rooms()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
