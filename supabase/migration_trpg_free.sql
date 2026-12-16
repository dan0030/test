-- =====================================================================
-- TRPG 탭: 모든 이용자에게 무료로 열기
--  - site_config.trpg_free 가 켜져 있으면 모든 로그인 계정이 이용권이 있는 것처럼 동작
--    (TRPG 기록 저장 · TRPG 사진 업로드 · my_trpg 의 active)
--  - 코드·이용권 구조는 그대로 둠: 나중에 다시 유료로 바꾸려면 trpg_free 만 false 로
--      update public.site_config set trpg_free = false where id;
-- =====================================================================
alter table public.site_config add column if not exists trpg_free boolean not null default true;
update public.site_config set trpg_free = true where id;

create or replace function public.onote_trpg_free()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select trpg_free from public.site_config where id), false);
$$;
revoke all on function public.onote_trpg_free() from public, anon;
grant execute on function public.onote_trpg_free() to authenticated;

create or replace function public.onote_trpg_active(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select p_uid is not null and (
    public.onote_trpg_free()
    or exists (select 1 from public.trpg_licenses l where l.user_id = p_uid and (l.until is null or l.until > now())));
$$;
revoke all on function public.onote_trpg_active(uuid) from public, anon;
grant execute on function public.onote_trpg_active(uuid) to authenticated;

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
    'img_bytes', public.onote_trpg_storage_used(),
    'img_limit', (public.onote_limits()->>'trpg_img')::bigint)
  from (select 1) x left join public.trpg_licenses l on l.user_id = (select auth.uid());
$$;
revoke all on function public.my_trpg() from public, anon;
grant execute on function public.my_trpg() to authenticated;
