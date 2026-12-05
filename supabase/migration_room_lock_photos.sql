-- =====================================================================
-- 공동작업실: 폴더 잠금(만든 사람만 수정) · 작업실 공동 사진 · 목록 카드용 표지/요약
--  (migration_rooms → room_folder → room_pfolders → room_docs 다음에 실행. 여러 번 실행해도 안전)
--  1) 폴더 data.locked = true 이면 폴더를 만든 사람만 폴더 정보·폴더 안 글을 고치거나 새로 만들 수 있음
--     (트리거로 막아서 글 저장·문서 저장·설정·불러오기 어느 길로도 못 고침)
--  2) 사진은 폴더가 아니라 작업실 공동 사진 탭으로 (지금 폴더에 있는 사진은 옮김)
--  3) 폴더 안 글 목록을 카드로 보여주도록 표지 이미지·요약을 함께 돌려줌
-- =====================================================================

-- ---------- 1) 폴더 잠금 ----------
create or replace function public.onote_pfolder_clean(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k in ('title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'locked');
$$;
revoke all on function public.onote_pfolder_clean(jsonb) from public, anon, authenticated;

-- 이 폴더를 지금 사람이 고칠 수 있는지 (잠기지 않았거나 만든 사람)
create or replace function public.onote_pfolder_can_edit(p_folder uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select not coalesce((f.data->>'locked')::boolean, false) or f.created_by = (select auth.uid())
                     from public.room_pfolders f where f.id = p_folder), true);
$$;
revoke all on function public.onote_pfolder_can_edit(uuid) from public, anon, authenticated;

create or replace function public.room_pfolder_set(p_folder uuid, p_key text, p_value jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; t timestamptz := now(); f public.room_pfolders;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  select * into f from public.room_pfolders where id = p_folder;
  if p_key not in ('title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'locked') then raise exception 'room_bad_value'; end if;
  if p_key = 'locked' and f.created_by is distinct from uid then raise exception 'room_folder_locked'; end if;
  if not public.onote_pfolder_can_edit(p_folder) then raise exception 'room_folder_locked'; end if;
  if p_key = 'title' and coalesce(trim(p_value #>> '{}'), '') = '' then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_value, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  update public.room_pfolders set data = data || jsonb_build_object(p_key, p_value), updated_at = t, updated_by = uid where id = p_folder;
  return t;
exception when check_violation then raise exception 'room_folder_too_big';
end; $$;

-- 잠긴 폴더 안의 글: 만든 사람만 새로 만들거나 고침 (지우기는 그대로: 쓴 사람·작업실 주인)
create or replace function public.onote_room_post_lock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.folder_id is not null and auth.uid() is not null and not public.onote_pfolder_can_edit(new.folder_id) then
    raise exception 'room_folder_locked';
  end if;
  return new;
end; $$;
revoke all on function public.onote_room_post_lock() from public, anon, authenticated;
drop trigger if exists room_post_lock on public.room_posts;
create trigger room_post_lock before insert or update on public.room_posts for each row execute function public.onote_room_post_lock();

create or replace function public.room_pfolder_get(p_folder uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; f public.room_pfolders;
begin
  select * into f from public.room_pfolders where id = p_folder;
  if f.id is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(f.room_id);
  return json_build_object('id', f.id, 'room_id', f.room_id, 'data', f.data,
    'by', public.onote_room_nick(f.room_id, f.created_by), 'mine', f.created_by = uid,
    'locked', coalesce((f.data->>'locked')::boolean, false), 'can_edit', public.onote_pfolder_can_edit(f.id),
    'can_delete', f.created_by = uid or public.onote_room_role(f.room_id) = 'owner',
    'updated_at', f.updated_at,
    'updated_by', case when f.updated_by is null then null else public.onote_room_nick(f.room_id, f.updated_by) end);
end; $$;

create or replace function public.room_pfolders(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', f.id, 'data', f.data - 'photos' - 'wishes',
      'locked', coalesce((f.data->>'locked')::boolean, false),
      'counts', (select coalesce(json_object_agg(c.kind, c.n), '{}'::json) from (
                   select p.kind, count(*) as n from public.room_posts p
                    where p.folder_id = f.id and (p.visibility <> 'private' or p.author = uid) group by p.kind) c),
      'by', public.onote_room_nick(p_room, f.created_by), 'mine', f.created_by = uid, 'updated_at', f.updated_at)
    order by f.created_at), '[]'::json)
    from public.room_pfolders f where f.room_id = p_room);
end; $$;

-- 글 열기: 잠긴 폴더면 만든 사람만 고칠 수 있다고 알려 줌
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
    'can_edit', (p.author = uid or p.edit_mode = 'members') and (p.folder_id is null or public.onote_pfolder_can_edit(p.folder_id)), 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- ---------- 3) 폴더 안 글 목록 (카드용 표지·요약 추가) ----------
create or replace function public.room_posts(p_room text, p_folder uuid default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'visibility', p.visibility, 'edit_mode', p.edit_mode, 'chars', p.chars,
      'kind', p.kind, 'imported', p.imported, 'folder_id', p.folder_id,
      -- 비밀번호 글은 목록에서 표지·요약을 보여주지 않음
      'thumb', case when p.visibility = 'password' and p.author is distinct from uid then null
                    else (select v from (values (p.data->>'image'), (p.data->>'cover')) x(v) where v ~ '^(rimg:|oimg:|https:)' limit 1) end,
      'summary', case when p.visibility = 'password' and p.author is distinct from uid then ''
                      else left(coalesce(nullif(p.data->>'subtitle', ''), nullif(p.data->>'summary', ''),
                                         trim(regexp_replace(regexp_replace(p.html, '<br\s*/?>', ' ', 'gi'), '<[^>]+>', '', 'g')), ''), 120) end,
      'mine', p.author = uid, 'author', public.onote_room_nick(p_room, p.author),
      'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p_room, p.updated_by), 'created_at', p.created_at,
      'can_edit', (p.author = uid or p.edit_mode = 'members') and (p.folder_id is null or public.onote_pfolder_can_edit(p.folder_id)))
    order by p.updated_at desc), '[]'::json)
    from public.room_posts p where p.room_id = p_room and (p_folder is null or p.folder_id = p_folder)
      and (p.visibility <> 'private' or p.author = uid));
end; $$;

-- ---------- 2) 작업실 공동 사진 ----------
create table if not exists public.room_photos (
  room_id    text primary key references public.rooms(id) on delete cascade,
  photos     jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and octet_length(photos::text) <= 1024 * 1024),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.room_photos enable row level security;
alter table public.room_photos force row level security;
revoke all on public.room_photos from public, anon, authenticated;

-- 폴더에 있던 사진을 작업실 공동 사진으로 옮김 (한 번만: 옮긴 뒤 폴더에서 사진 칸을 지움)
insert into public.room_photos (room_id, photos)
select f.room_id, jsonb_agg(ph order by f.created_at)
  from public.room_pfolders f, jsonb_array_elements(case when jsonb_typeof(f.data->'photos') = 'array' then f.data->'photos' else '[]'::jsonb end) ph
 group by f.room_id
on conflict (room_id) do update set photos = public.room_photos.photos || excluded.photos;
update public.room_pfolders set data = data - 'photos' - 'wishes' where data ? 'photos' or data ? 'wishes';

create or replace function public.room_photos_get(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); r public.room_photos;
begin
  select * into r from public.room_photos where room_id = p_room;
  return json_build_object('photos', coalesce(r.photos, '[]'::jsonb), 'updated_at', r.updated_at,
    'updated_by', case when r.updated_by is null then null else public.onote_room_nick(p_room, r.updated_by) end);
end; $$;

create or replace function public.room_photos_set(p_room text, p_photos jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); t timestamptz := now();
begin
  if jsonb_typeof(coalesce(p_photos, '[]'::jsonb)) <> 'array' then raise exception 'room_bad_value'; end if;
  if octet_length(p_photos::text) > 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  insert into public.room_photos (room_id, photos, updated_at, updated_by) values (p_room, p_photos, t, uid)
  on conflict (room_id) do update set photos = excluded.photos, updated_at = t, updated_by = uid;
  return t;
end; $$;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array[
    'room_pfolder_set(uuid,text,jsonb)', 'room_pfolder_get(uuid)', 'room_post_get(uuid,text)', 'room_pfolders(text)', 'room_posts(text,uuid)',
    'room_photos_get(text)', 'room_photos_set(text,jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
