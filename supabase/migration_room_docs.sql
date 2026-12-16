-- =====================================================================
-- 공동작업실: 원래 에디터로 쓰는 문서 + 작업실 커미션
--  (migration_rooms.sql → migration_room_folder.sql → migration_room_pfolders.sql 다음에 실행. 여러 번 실행해도 안전)
--  1) 작업실 글에 '문서 데이터'(data) 칸: 캐릭터·세계관 위키 문서, 연성(회차별 글)을 개인 작업실과 같은 에디터로 씀
--  2) 작업실 '커미션' 탭: 같이 넣을 커미션 / 추천 커미션, 참여·좋아요 (폴더 안 커미션 탭은 없앰)
-- =====================================================================

-- ---------- 1) 문서 데이터 ----------
alter table public.room_posts add column if not exists data jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'room_posts_data_size') then
    alter table public.room_posts add constraint room_posts_data_size check (data is null or octet_length(data::text) <= 1024 * 1024);
  end if;
end $$;

-- 작업실 글 공간 (글 + 문서 데이터, 30MB)
create or replace function public.onote_room_post_bytes(p_room text, p_except uuid default null)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(octet_length(html) + coalesce(octet_length(data::text), 0)), 0) from public.room_posts
   where room_id = p_room and (p_except is null or id <> p_except);
$$;
revoke all on function public.onote_room_post_bytes(text, uuid) from public, anon, authenticated;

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
    return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'locked', st, 'author', public.onote_room_nick(p.room_id, p.author),
      'visibility', p.visibility, 'kind', p.kind, 'folder_id', p.folder_id);
  end if;
  return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'html', p.html, 'data', p.data, 'visibility', p.visibility,
    'edit_mode', p.edit_mode, 'version', p.version, 'mine', p.author = uid, 'author', public.onote_room_nick(p.room_id, p.author),
    'kind', p.kind, 'imported', p.imported, 'folder_id', p.folder_id,
    'can_edit', p.author = uid or p.edit_mode = 'members', 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- 문서 데이터 저장 (버전이 다르면 'room_conflict', p_force면 덮어씀). 권한은 글 저장과 같음
create or replace function public.room_post_save_data(p_post uuid, p_title text, p_data jsonb, p_chars int,
  p_version int default null, p_pw text default null, p_force boolean default false)
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid; p public.room_posts; st text;
begin
  select * into p from public.room_posts where id = p_post for update;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  uid := public.onote_room_need(p.room_id);
  if p.author is distinct from uid then
    if p.edit_mode <> 'members' or p.visibility = 'private' then raise exception 'room_no_edit'; end if;
    st := public.onote_room_pw_ok(p, p_pw);
    if st in ('need', 'wrong', 'wait') then return json_build_object('error', st); end if;
    if st <> 'ok' then raise exception 'room_no_edit'; end if;
  end if;
  if octet_length(coalesce(p_data, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_post_too_big'; end if;
  if not p_force and p_version is not null and p_version <> p.version then raise exception 'room_conflict'; end if;
  if public.onote_room_post_bytes(p.room_id, p.id) + octet_length(p.html) + octet_length(coalesce(p_data, 'null'::jsonb)::text) > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
  update public.room_posts set title = left(coalesce(p_title, ''), 200), data = p_data, chars = greatest(0, coalesce(p_chars, 0)),
    version = p.version + 1, updated_at = now(), updated_by = uid where id = p.id;
  return json_build_object('id', p.id, 'version', p.version + 1);
end; $$;

-- 불러오기: 글(html) 또는 문서 데이터(data)의 복사본을 폴더 안에
drop function if exists public.room_post_import(uuid, text, text, text, int, text);
create or replace function public.room_post_import(p_folder uuid, p_kind text, p_title text, p_html text, p_chars int,
  p_visibility text default 'public', p_data jsonb default null)
returns json language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; nid uuid; sz bigint;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  if p_kind not in ('character', 'world', 'story', 'plot', 'ssul', 'memo') or p_visibility not in ('public', 'private') then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_html, '')) > 512 * 1024 or octet_length(coalesce(p_data, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_post_too_big'; end if;
  if (select count(*) from public.room_posts where room_id = rid) >= 1000 then raise exception 'room_post_limit'; end if;
  sz := octet_length(coalesce(p_html, '')) + coalesce(octet_length(p_data::text), 0);
  if public.onote_room_post_bytes(rid) + sz > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
  insert into public.room_posts (room_id, folder_id, author, title, html, data, chars, updated_by, kind, imported, visibility)
    values (rid, p_folder, uid, left(coalesce(p_title, ''), 200), coalesce(p_html, ''), p_data, greatest(0, coalesce(p_chars, 0)), uid, p_kind, true, p_visibility)
    returning id into nid;
  return json_build_object('id', nid, 'version', 1);
end; $$;

-- ---------- 2) 작업실 커미션 ----------
create table if not exists public.room_wishes (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  kind       text not null default 'together' check (kind in ('together', 'recommend')),
  data       jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 64 * 1024),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists room_wishes_room on public.room_wishes (room_id, created_at desc);

-- 같이 넣기 참여 / 추천 좋아요
create table if not exists public.room_wish_marks (
  wish_id uuid not null references public.room_wishes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  what    text not null check (what in ('join', 'like')),
  at      timestamptz not null default now(),
  primary key (wish_id, user_id, what)
);
do $$ declare t text; begin
  foreach t in array array['room_wishes', 'room_wish_marks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

create or replace function public.room_wishes(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); owner boolean := public.onote_room_role(p_room) = 'owner';
begin
  return (select coalesce(json_agg(json_build_object(
      'id', w.id, 'kind', w.kind, 'data', w.data, 'by', public.onote_room_nick(p_room, w.created_by),
      'mine', w.created_by = uid, 'can_edit', w.created_by = uid or owner, 'created_at', w.created_at, 'updated_at', w.updated_at,
      'joiners', (select coalesce(json_agg(public.onote_room_nick(p_room, m.user_id) order by m.at), '[]'::json)
                    from public.room_wish_marks m join public.room_members rm on rm.room_id = p_room and rm.user_id = m.user_id
                   where m.wish_id = w.id and m.what = 'join'),
      'joined', exists (select 1 from public.room_wish_marks m where m.wish_id = w.id and m.user_id = uid and m.what = 'join'),
      'likes', (select count(*) from public.room_wish_marks m join public.room_members rm on rm.room_id = p_room and rm.user_id = m.user_id
                 where m.wish_id = w.id and m.what = 'like'),
      'liked', exists (select 1 from public.room_wish_marks m where m.wish_id = w.id and m.user_id = uid and m.what = 'like'))
    order by w.created_at desc), '[]'::json)
    from public.room_wishes w where w.room_id = p_room);
end; $$;

-- 새로 담기(p_id null) 또는 고치기 (담은 사람·작업실 주인)
create or replace function public.room_wish_save(p_room text, p_id uuid, p_kind text, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); w public.room_wishes; nid uuid;
begin
  if p_kind not in ('together', 'recommend') then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_data, '{}'::jsonb)::text) > 64 * 1024 then raise exception 'room_wish_too_big'; end if;
  if p_id is null then
    if (select count(*) from public.room_wishes where room_id = p_room) >= 300 then raise exception 'room_wish_limit'; end if;
    insert into public.room_wishes (room_id, kind, data, created_by) values (p_room, p_kind, coalesce(p_data, '{}'::jsonb), uid) returning id into nid;
    -- 같이 넣자고 올린 사람은 처음부터 참여
    if p_kind = 'together' then insert into public.room_wish_marks (wish_id, user_id, what) values (nid, uid, 'join'); end if;
    return nid;
  end if;
  select * into w from public.room_wishes where id = p_id and room_id = p_room;
  if w.id is null then raise exception 'room_wish_not_found'; end if;
  if w.created_by is distinct from uid and public.onote_room_role(p_room) <> 'owner' then raise exception 'room_no_edit'; end if;
  update public.room_wishes set kind = p_kind, data = coalesce(p_data, '{}'::jsonb), updated_at = now() where id = w.id;
  return w.id;
end; $$;

create or replace function public.room_wish_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare w public.room_wishes;
begin
  select * into w from public.room_wishes where id = p_id;
  if w.id is null then return; end if;
  perform public.onote_room_need(w.room_id);
  if w.created_by is distinct from auth.uid() and public.onote_room_role(w.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  delete from public.room_wishes where id = w.id;
end; $$;

-- 참여하기 / 좋아요 켜고 끄기 → 지금 상태(true = 켜짐)
create or replace function public.room_wish_mark(p_id uuid, p_what text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare w public.room_wishes; uid uuid;
begin
  select * into w from public.room_wishes where id = p_id;
  if w.id is null then raise exception 'room_wish_not_found'; end if;
  uid := public.onote_room_need(w.room_id);
  if p_what not in ('join', 'like') then raise exception 'room_bad_value'; end if;
  if exists (select 1 from public.room_wish_marks where wish_id = p_id and user_id = uid and what = p_what) then
    delete from public.room_wish_marks where wish_id = p_id and user_id = uid and what = p_what;
    return false;
  end if;
  insert into public.room_wish_marks (wish_id, user_id, what) values (p_id, uid, p_what);
  return true;
end; $$;

-- 나가거나 내보내진 사람의 참여·좋아요 정리
create or replace function public.onote_room_member_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_wish_marks m using public.room_wishes w
   where m.wish_id = w.id and w.room_id = old.room_id and m.user_id = old.user_id;
  return old;
end; $$;
revoke all on function public.onote_room_member_gone() from public, anon, authenticated;
drop trigger if exists room_member_gone on public.room_members;
create trigger room_member_gone after delete on public.room_members for each row execute function public.onote_room_member_gone();

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array[
    'room_post_get(uuid,text)', 'room_post_save_data(uuid,text,jsonb,int,int,text,boolean)',
    'room_post_import(uuid,text,text,text,int,text,jsonb)',
    'room_wishes(text)', 'room_wish_save(text,uuid,text,jsonb)', 'room_wish_delete(uuid)', 'room_wish_mark(uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
