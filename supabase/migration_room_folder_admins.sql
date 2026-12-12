-- =====================================================================
-- 공동작업실: 폴더 관리자
--  (migration_room_comments_nested.sql 다음에 실행. 여러 번 실행해도 안전)
--  - 폴더를 만든 사람이 작업실 참여자 중 몇 명을 '폴더 관리자'로 정함 (만든 사람만 정하고 바꿈)
--  - 폴더 관리자 = 만든 사람 + 지정된 사람. 이 폴더 안의
--      · 비공개 글을 보고 고칠 수 있음 (쓴 사람이 '나만 편집'으로 둔 글도)
--      · '나만 수정'으로 잠긴 폴더여도 폴더 정보와 글을 고칠 수 있음 (잠그기/풀기는 만든 사람만)
--  - 비밀번호 글은 그대로 비밀번호가 있어야 열림
--  - 작업실에서 나가거나 내보내진 사람은 관리자 목록에서 빠짐
-- =====================================================================

alter table public.room_pfolders add column if not exists managers uuid[] not null default '{}';

-- 지금 사람이 이 폴더의 관리자인지 (만든 사람 또는 지정된 관리자)
create or replace function public.onote_pfolder_admin(p_folder uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select f.created_by = (select auth.uid()) or (select auth.uid()) = any(f.managers)
                     from public.room_pfolders f where f.id = p_folder), false);
$$;
revoke all on function public.onote_pfolder_admin(uuid) from public, anon, authenticated;

-- 이 폴더를 고칠 수 있는지 (잠기지 않았거나 폴더 관리자)
create or replace function public.onote_pfolder_can_edit(p_folder uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select not coalesce((f.data->>'locked')::boolean, false) or public.onote_pfolder_admin(f.id)
                     from public.room_pfolders f where f.id = p_folder), true);
$$;
revoke all on function public.onote_pfolder_can_edit(uuid) from public, anon, authenticated;

-- 이 글을 볼 수 있는 사람인지: 비공개 글은 쓴 사람 + 그 폴더 관리자
create or replace function public.onote_room_pw_ok(p public.room_posts, p_pw text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if p.author = uid or p.visibility = 'public' then return 'ok'; end if;
  if p.visibility = 'private' then
    if p.folder_id is not null and public.onote_pfolder_admin(p.folder_id) then return 'ok'; end if;
    return 'private';
  end if;
  if p_pw is null or p_pw = '' then return 'need'; end if;
  if (select count(*) from public.room_pw_tries where user_id = uid and at > now() - interval '10 minutes') >= 10 then return 'wait'; end if;
  if p.pw_hash is not null and extensions.crypt(p_pw, p.pw_hash) = p.pw_hash then return 'ok'; end if;
  insert into public.room_pw_tries (user_id) values (uid);
  delete from public.room_pw_tries where at < now() - interval '1 day';
  return 'wrong';
end; $$;
revoke all on function public.onote_room_pw_ok(public.room_posts, text) from public, anon, authenticated;

-- 글을 고칠 수 있는지 (비밀번호는 따로 확인): 쓴 사람, 폴더 관리자, '참여자 모두 편집'인 공개·비밀번호 글
create or replace function public.onote_room_post_can_edit(p public.room_posts)
returns boolean language sql stable security definer set search_path = '' as $$
  select (p.author = (select auth.uid())
          or (p.folder_id is not null and public.onote_pfolder_admin(p.folder_id))
          or (p.edit_mode = 'members' and p.visibility <> 'private'))
     and (p.folder_id is null or public.onote_pfolder_can_edit(p.folder_id));
$$;
revoke all on function public.onote_room_post_can_edit(public.room_posts) from public, anon, authenticated;

-- 목록에서 보이는 글인지
create or replace function public.onote_room_post_visible(p public.room_posts)
returns boolean language sql stable security definer set search_path = '' as $$
  select p.visibility <> 'private' or p.author = (select auth.uid())
      or (p.folder_id is not null and public.onote_pfolder_admin(p.folder_id));
$$;
revoke all on function public.onote_room_post_visible(public.room_posts) from public, anon, authenticated;

-- ---------- 폴더 ----------
create or replace function public.room_pfolder_get(p_folder uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; f public.room_pfolders;
begin
  select * into f from public.room_pfolders where id = p_folder;
  if f.id is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(f.room_id);
  return json_build_object('id', f.id, 'room_id', f.room_id, 'data', f.data,
    'by', public.onote_room_nick(f.room_id, f.created_by), 'mine', f.created_by = uid,
    'admin', public.onote_pfolder_admin(f.id),
    'managers', (select coalesce(json_agg(json_build_object('id', m.user_id, 'nick', m.nick) order by m.joined_at), '[]'::json)
                   from public.room_members m where m.room_id = f.room_id and m.user_id = any(f.managers)),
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
      'admin', f.created_by = uid or uid = any(f.managers),
      'managers', coalesce(array_length(f.managers, 1), 0),
      'counts', (select coalesce(json_object_agg(c.kind, c.n), '{}'::json) from (
                   select p.kind, count(*) as n from public.room_posts p
                    where p.folder_id = f.id and (p.visibility <> 'private' or p.author = uid or f.created_by = uid or uid = any(f.managers))
                    group by p.kind) c),
      'by', public.onote_room_nick(p_room, f.created_by), 'mine', f.created_by = uid, 'updated_at', f.updated_at)
    order by f.created_at), '[]'::json)
    from public.room_pfolders f where f.room_id = p_room);
end; $$;

-- 폴더 관리자 정하기: 폴더를 만든 사람만 (만든 사람이 나갔으면 작업실 주인). 작업실 참여자만, 최대 10명
create or replace function public.room_pfolder_managers_set(p_folder uuid, p_users uuid[])
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid; f public.room_pfolders; ids uuid[];
begin
  select * into f from public.room_pfolders where id = p_folder for update;
  if f.id is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(f.room_id);
  if f.created_by is distinct from uid
     and not (public.onote_room_role(f.room_id) = 'owner'
              and not exists (select 1 from public.room_members where room_id = f.room_id and user_id = f.created_by)) then
    raise exception 'room_folder_creator_only';
  end if;
  select coalesce(array_agg(distinct m.user_id), '{}') into ids from public.room_members m
   where m.room_id = f.room_id and m.user_id = any(coalesce(p_users, '{}')) and m.user_id is distinct from f.created_by;
  if coalesce(array_length(ids, 1), 0) > 10 then raise exception 'room_bad_value'; end if;
  update public.room_pfolders set managers = ids, updated_at = now(), updated_by = uid where id = f.id;
  return (select coalesce(json_agg(json_build_object('id', m.user_id, 'nick', m.nick) order by m.joined_at), '[]'::json)
            from public.room_members m where m.room_id = f.room_id and m.user_id = any(ids));
end; $$;

-- ---------- 글 ----------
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
      'can_edit', public.onote_room_post_can_edit(p))
    order by p.updated_at desc), '[]'::json)
    from public.room_posts p where p.room_id = p_room and (p_folder is null or p.folder_id = p_folder)
      and public.onote_room_post_visible(p));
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
  return json_build_object('id', p.id, 'room_id', p.room_id, 'title', p.title, 'html', p.html, 'data', p.data, 'visibility', p.visibility,
    'edit_mode', p.edit_mode, 'version', p.version, 'mine', p.author = uid, 'author', public.onote_room_nick(p.room_id, p.author),
    'kind', p.kind, 'imported', p.imported, 'folder_id', p.folder_id,
    'can_edit', public.onote_room_post_can_edit(p), 'has_pw', p.pw_hash is not null,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', public.onote_room_nick(p.room_id, p.updated_by));
end; $$;

-- 글 저장 (html): 폴더 관리자도 비공개·'나만 편집' 글을 고칠 수 있음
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
    if not (p.edit_mode = 'members' and p.visibility <> 'private')
       and not (p.folder_id is not null and public.onote_pfolder_admin(p.folder_id)) then raise exception 'room_no_edit'; end if;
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

-- 문서 데이터 저장: 권한은 글 저장과 같음
create or replace function public.room_post_save_data(p_post uuid, p_title text, p_data jsonb, p_chars int,
  p_version int default null, p_pw text default null, p_force boolean default false)
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid; p public.room_posts; st text;
begin
  select * into p from public.room_posts where id = p_post for update;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  uid := public.onote_room_need(p.room_id);
  if p.author is distinct from uid then
    if not (p.edit_mode = 'members' and p.visibility <> 'private')
       and not (p.folder_id is not null and public.onote_pfolder_admin(p.folder_id)) then raise exception 'room_no_edit'; end if;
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

-- ---------- 나가거나 내보내진 사람은 폴더 관리자에서 뺌 (기존 정리에 더함) ----------
create or replace function public.onote_room_member_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_wish_marks m using public.room_wishes w
   where m.wish_id = w.id and w.room_id = old.room_id and m.user_id = old.user_id;
  delete from public.room_routines where room_id = old.room_id and user_id = old.user_id;
  delete from public.room_deadline_plans p using public.room_deadlines d
   where p.deadline_id = d.id and d.room_id = old.room_id and p.user_id = old.user_id;
  update public.room_pfolders set managers = array_remove(managers, old.user_id)
   where room_id = old.room_id and old.user_id = any(managers);
  return old;
end; $$;
revoke all on function public.onote_room_member_gone() from public, anon, authenticated;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array['room_pfolder_managers_set(uuid,uuid[])', 'room_pfolder_get(uuid)', 'room_pfolders(text)',
    'room_posts(text,uuid)', 'room_post_get(uuid,text)', 'room_post_save(text,uuid,text,text,int,int,text,boolean)',
    'room_post_save_data(uuid,text,jsonb,int,int,text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
