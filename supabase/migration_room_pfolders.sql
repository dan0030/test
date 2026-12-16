-- =====================================================================
-- 공동작업실 안의 페어 폴더
--  (migration_rooms.sql → migration_room_folder.sql 다음에 실행. 여러 번 실행해도 안전)
--  - 작업실 안에 페어 폴더를 여러 개 만들거나, 내 페어 폴더를 통째로 복사해 불러옴
--  - 폴더 안에 캐릭터·세계관·연성·플롯·썰·메모 글, 사진, 커미션
--  - 작업실 '글' 탭과 페어틀은 없앰 → 글은 모두 폴더 안에 (room_posts.folder_id)
--  - 작업실 하나에 하나뿐이던 room_folder(페어틀·사진·커미션)는 폴더별 자료로 바뀌어 없앰
-- =====================================================================

create table if not exists public.room_pfolders (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 2 * 1024 * 1024),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
create index if not exists room_pfolders_room on public.room_pfolders (room_id, created_at);
alter table public.room_pfolders enable row level security;
alter table public.room_pfolders force row level security;
revoke all on public.room_pfolders from public, anon, authenticated;

alter table public.room_posts add column if not exists folder_id uuid references public.room_pfolders(id) on delete cascade;
create index if not exists room_posts_folder on public.room_posts (folder_id, updated_at desc);

-- 예전 '작업실 하나에 폴더 자료 하나'는 없앰 (이 기능을 쓰기 전에 바뀌어 남은 자료 없음)
drop function if exists public.room_folder_get(text);
drop function if exists public.room_folder_set(text, text, jsonb);
drop table if exists public.room_folder;

-- 폴더 자료로 받는 항목만 남김
create or replace function public.onote_pfolder_clean(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k in ('title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'photos', 'wishes');
$$;
revoke all on function public.onote_pfolder_clean(jsonb) from public, anon, authenticated;

create or replace function public.onote_pfolder_room(p_folder uuid)
returns text language sql stable security definer set search_path = '' as $$
  select room_id from public.room_pfolders where id = p_folder;
$$;
revoke all on function public.onote_pfolder_room(uuid) from public, anon, authenticated;

-- ---------- 폴더 ----------
-- 목록: 사진·커미션은 개수만, 글은 내가 볼 수 있는 것만 종류별로 셈
create or replace function public.room_pfolders(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', f.id, 'data', f.data - 'photos' - 'wishes',
      'photos', coalesce(jsonb_array_length(case when jsonb_typeof(f.data->'photos') = 'array' then f.data->'photos' end), 0),
      'wishes', coalesce(jsonb_array_length(case when jsonb_typeof(f.data->'wishes') = 'array' then f.data->'wishes' end), 0),
      'counts', (select coalesce(json_object_agg(c.kind, c.n), '{}'::json) from (
                   select p.kind, count(*) as n from public.room_posts p
                    where p.folder_id = f.id and (p.visibility <> 'private' or p.author = uid) group by p.kind) c),
      'by', public.onote_room_nick(p_room, f.created_by), 'mine', f.created_by = uid, 'updated_at', f.updated_at)
    order by f.created_at), '[]'::json)
    from public.room_pfolders f where f.room_id = p_room);
end; $$;

create or replace function public.room_pfolder_get(p_folder uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; f public.room_pfolders;
begin
  select * into f from public.room_pfolders where id = p_folder;
  if f.id is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(f.room_id);
  return json_build_object('id', f.id, 'room_id', f.room_id, 'data', f.data,
    'by', public.onote_room_nick(f.room_id, f.created_by), 'mine', f.created_by = uid,
    'can_delete', f.created_by = uid or public.onote_room_role(f.room_id) = 'owner',
    'updated_at', f.updated_at,
    'updated_by', case when f.updated_by is null then null else public.onote_room_nick(f.room_id, f.updated_by) end);
end; $$;

create or replace function public.room_pfolder_create(p_room text, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); d jsonb := public.onote_pfolder_clean(p_data); nid uuid;
begin
  if (select count(*) from public.room_pfolders where room_id = p_room) >= 50 then raise exception 'room_folder_limit'; end if;
  if coalesce(trim(d->>'title'), '') = '' then raise exception 'room_bad_value'; end if;
  if octet_length(d::text) > 2 * 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  insert into public.room_pfolders (room_id, data, created_by, updated_by) values (p_room, d, uid, uid) returning id into nid;
  return nid;
end; $$;

-- 한 항목만 바꿈 (다른 참여자가 다른 탭을 고쳐도 서로 덮어쓰지 않게). 참여자 모두 고칠 수 있음
create or replace function public.room_pfolder_set(p_folder uuid, p_key text, p_value jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; t timestamptz := now();
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  if p_key not in ('title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'photos', 'wishes') then raise exception 'room_bad_value'; end if;
  if p_key = 'title' and coalesce(trim(p_value #>> '{}'), '') = '' then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_value, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  update public.room_pfolders set data = data || jsonb_build_object(p_key, p_value), updated_at = t, updated_by = uid where id = p_folder;
  return t;
exception when check_violation then raise exception 'room_folder_too_big';
end; $$;

-- 지우기: 만든 사람 또는 작업실 주인. 폴더 안 글도 함께 지워짐
create or replace function public.room_pfolder_delete(p_folder uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare f public.room_pfolders;
begin
  select * into f from public.room_pfolders where id = p_folder;
  if f.id is null then return; end if;
  perform public.onote_room_need(f.room_id);
  if f.created_by is distinct from auth.uid() and public.onote_room_role(f.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  delete from public.room_pfolders where id = f.id;
end; $$;

-- ---------- 폴더 안 글 ----------
drop function if exists public.room_posts(text);
create or replace function public.room_posts(p_room text, p_folder uuid default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'visibility', p.visibility, 'edit_mode', p.edit_mode, 'chars', p.chars,
      'kind', p.kind, 'imported', p.imported, 'folder_id', p.folder_id,
      'mine', p.author = uid, 'author', public.onote_room_nick(p_room, p.author),
      'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p_room, p.updated_by), 'created_at', p.created_at,
      'can_edit', p.author = uid or p.edit_mode = 'members')
    order by p.updated_at desc), '[]'::json)
    from public.room_posts p where p.room_id = p_room and (p_folder is null or p.folder_id = p_folder)
      and (p.visibility <> 'private' or p.author = uid));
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
    return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'locked', st, 'author', public.onote_room_nick(p.room_id, p.author),
      'visibility', p.visibility, 'kind', p.kind, 'folder_id', p.folder_id);
  end if;
  return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'html', p.html, 'visibility', p.visibility,
    'edit_mode', p.edit_mode, 'version', p.version, 'mine', p.author = uid, 'author', public.onote_room_nick(p.room_id, p.author),
    'kind', p.kind, 'imported', p.imported, 'folder_id', p.folder_id,
    'can_edit', p.author = uid or p.edit_mode = 'members', 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- 폴더 안에 빈 글 만들기 (종류: 캐릭터·세계관·연성·플롯·썰·메모)
create or replace function public.room_post_new(p_folder uuid, p_kind text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; nid uuid;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  if p_kind not in ('character', 'world', 'story', 'plot', 'ssul', 'memo') then raise exception 'room_bad_value'; end if;
  if (select count(*) from public.room_posts where room_id = rid) >= 1000 then raise exception 'room_post_limit'; end if;
  insert into public.room_posts (room_id, folder_id, author, kind, updated_by) values (rid, p_folder, uid, p_kind, uid) returning id into nid;
  return nid;
end; $$;

-- 개인 작업실 글의 복사본을 폴더 안에 만들기
drop function if exists public.room_post_import(text, text, text, text, int, text);
create or replace function public.room_post_import(p_folder uuid, p_kind text, p_title text, p_html text, p_chars int, p_visibility text default 'public')
returns json language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; total bigint; nid uuid;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  if p_kind not in ('character', 'world', 'story', 'plot', 'ssul', 'memo') or p_visibility not in ('public', 'private') then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_html, '')) > 512 * 1024 then raise exception 'room_post_too_big'; end if;
  if (select count(*) from public.room_posts where room_id = rid) >= 1000 then raise exception 'room_post_limit'; end if;
  select coalesce(sum(octet_length(html)), 0) into total from public.room_posts where room_id = rid;
  if total + octet_length(coalesce(p_html, '')) > 30 * 1024 * 1024 then raise exception 'room_space'; end if;
  insert into public.room_posts (room_id, folder_id, author, title, html, chars, updated_by, kind, imported, visibility)
    values (rid, p_folder, uid, left(coalesce(p_title, ''), 200), coalesce(p_html, ''), greatest(0, coalesce(p_chars, 0)), uid, p_kind, true, p_visibility)
    returning id into nid;
  return json_build_object('id', nid, 'version', 1);
end; $$;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array[
    'room_pfolders(text)', 'room_pfolder_get(uuid)', 'room_pfolder_create(text,jsonb)', 'room_pfolder_set(uuid,text,jsonb)',
    'room_pfolder_delete(uuid)', 'room_posts(text,uuid)', 'room_post_get(uuid,text)', 'room_post_new(uuid,text)',
    'room_post_import(uuid,text,text,text,int,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
