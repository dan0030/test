-- TRPG 사진 공간을 기본 사진 공간과 합침 (2026-12)
-- - 예전 TRPG 사진(파일 이름 't-'로 시작)도 기본 사진 공간(img_user)에 같이 계산
-- - 올리기 허용 여부도 모든 사진에 같은 규칙(onote_can_upload) 적용
-- - TRPG 기록(글)은 그대로 따로 20MB (trpg_db)
create or replace function public.onote_storage_used()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0)
    from storage.objects o
   where o.bucket_id in ('img', 'font') and o.owner_id = (select auth.uid())::text;
$$;

alter policy img_insert_own on storage.objects
  with check (bucket_id = 'img' and (storage.foldername(name))[1] = (select auth.uid())::text and public.onote_can_upload());

create or replace function public.my_usage()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'db_bytes', (select coalesce(sum(pg_column_size(data)), 0) from public.items where user_id = (select auth.uid()) and type not like 'trpg-%'),
    'db_limit', (public.onote_limits()->>'db_user')::bigint,
    'img_bytes', public.onote_storage_used(),
    'img_count', (select count(*) from storage.objects o where o.bucket_id = 'img' and o.owner_id = (select auth.uid())::text),
    'img_limit', (public.onote_limits()->>'img_user')::bigint,
    'site_db_tight', pg_total_relation_size('public.items') > (public.onote_limits()->>'db_site')::bigint,
    'site_img_tight', public.onote_bucket_used() > (public.onote_limits()->>'img_site')::bigint);
$$;

-- my_trpg: 사진은 이제 기본 공간에서 함께 보여주므로 img_* 항목은 기본 공간 값을 그대로 돌려줌 (shared:true)
create or replace function public.my_trpg()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'free', public.onote_trpg_free(),
    'licensed', public.onote_trpg_free() or l.user_id is not null,
    'active', public.onote_trpg_free() or (l.user_id is not null and (l.until is null or l.until > now())),
    'until', case when public.onote_trpg_free() then null else l.until end,
    'since', l.since,
    'db_bytes', (select coalesce(sum(pg_column_size(data)), 0) from public.items where user_id = (select auth.uid()) and type like 'trpg-%'),
    'db_limit', (public.onote_limits()->>'trpg_db')::bigint,
    'img_shared', true,
    'img_bytes', public.onote_storage_used(),
    'img_limit', (public.onote_limits()->>'img_user')::bigint)
  from (select 1) x left join public.trpg_licenses l on l.user_id = (select auth.uid());
$$;

-- 더 이상 쓰지 않는 TRPG 전용 사진 한도 함수 정리
drop function if exists public.onote_trpg_can_upload();
