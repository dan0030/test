-- =====================================================================
-- 공동작업실: 썰 백업 아카이브
--  (migration_room_todo_order.sql 다음에 실행. 여러 번 실행해도 안전)
--  - 페어 폴더마다 '썰 아카이브' 꾸미기 설정(표지·디자인·카테고리)을 저장할 수 있게
--    room_pfolder_set 이 'ssulArchive' 값을 받도록 함 (나머지 규칙은 그대로)
--  - room_ssul_posts: 폴더 안 썰 글을 내용까지 한 번에 받음 (아카이브 화면용, 읽기 전용)
--    볼 수 있는 글만: 공개 글, 내 글, 폴더 관리자가 볼 수 있는 비공개 글. 비밀번호 글은 내 글만
--  - 표나 기존 자료는 바꾸지 않음 (함수만 새로 만들거나 바꿈)
-- =====================================================================

create or replace function public.room_pfolder_set(p_folder uuid, p_key text, p_value jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid; t timestamptz := now(); f public.room_pfolders;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  select * into f from public.room_pfolders where id = p_folder;
  if p_key not in ('title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'locked', 'ssulArchive') then raise exception 'room_bad_value'; end if;
  if p_key = 'locked' and f.created_by is distinct from uid then raise exception 'room_folder_locked'; end if;
  if not public.onote_pfolder_can_edit(p_folder) then raise exception 'room_folder_locked'; end if;
  if p_key = 'title' and coalesce(trim(p_value #>> '{}'), '') = '' then raise exception 'room_bad_value'; end if;
  if p_key = 'ssulArchive' and p_value is not null and jsonb_typeof(p_value) <> 'object' then raise exception 'room_bad_value'; end if;
  if octet_length(coalesce(p_value, 'null'::jsonb)::text) > 1024 * 1024 then raise exception 'room_folder_too_big'; end if;
  update public.room_pfolders set data = data || jsonb_build_object(p_key, p_value), updated_at = t, updated_by = uid where id = p_folder;
  return t;
exception when check_violation then raise exception 'room_folder_too_big';
end; $$;

create or replace function public.room_ssul_posts(p_folder uuid)
returns json language plpgsql stable security definer set search_path = '' as $$
declare rid text := public.onote_pfolder_room(p_folder); uid uuid;
begin
  if rid is null then raise exception 'room_folder_not_found'; end if;
  uid := public.onote_room_need(rid);
  return (select coalesce(json_agg(json_build_object(
      'id', p.id, 'title', p.title, 'html', p.html, 'data', p.data, 'version', p.version, 'visibility', p.visibility,
      'mine', p.author = uid, 'author', public.onote_room_nick(rid, p.author),
      'can_edit', public.onote_room_post_can_edit(p), 'created_at', p.created_at, 'updated_at', p.updated_at)
    order by p.created_at), '[]'::json)
    from public.room_posts p
   where p.folder_id = p_folder and p.kind = 'ssul'
     and public.onote_room_post_visible(p)
     and (p.visibility <> 'password' or p.author = uid));
end; $$;

do $$ declare f text; begin
  foreach f in array array['room_pfolder_set(uuid,text,jsonb)', 'room_ssul_posts(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
