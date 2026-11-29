-- =====================================================================
-- O-note: 유료 TRPG 탭 (판매 코드 · 이용권 · TRPG 전용 저장 공간)
--
--  · 판매 코드: 운영자가 만들고 포스타입·투비컨티뉴드 등에서 판매.
--      - days   : 이용 기간(일). 비우면 영구 이용권
--      - max_uses: 몇 명이 쓸 수 있는지 (1 = 한 사람용, 여러 명 = 공유 코드)
--      - 같은 계정은 같은 코드를 두 번 쓸 수 없음
--      - 기간형 코드를 이어서 등록하면 남은 기간 뒤에 더해짐
--  · 이용권: 계정마다 한 줄 (until = 끝나는 시각, null = 영구)
--  · TRPG 전용 저장 공간: 기본 공간(1인당 기록 20MB · 사진 100MB)과 따로
--      - 기록: items 표의 trpg-* 행만 따로 계산 (1인 20MB)
--      - 사진: 'img' 버킷에서 파일 이름이 't-'로 시작하는 파일만 따로 계산 (1인 200MB)
--      - 이용권이 없거나 끝나면 TRPG 자료를 새로 만들거나 늘릴 수 없음 (읽기·지우기는 항상 가능)
--      - 사이트 전체 안전장치(경보선)는 기존과 같이 함께 적용
--  · 보안: 새 표는 RLS 강제 + 정책 없음 → 함수(RPC)로만 접근. 운영자 함수는 2단계 인증 필요
--  · 코드 맞히기 방지: 계정당 1시간에 틀린 시도 10번까지
-- =====================================================================

-- ---------- 표 ----------
create table if not exists public.trpg_codes (
  code       text primary key check (code ~ '^[A-Z0-9-]{6,32}$'),
  days       int  check (days between 1 and 3650),          -- null = 영구
  max_uses   int  not null default 1 check (max_uses between 1 and 100000),
  used       int  not null default 0 check (used >= 0),
  note       text check (char_length(note) <= 200),
  expires_at timestamptz,                                   -- 코드 자체의 등록 기한
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.trpg_licenses (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  until      timestamptz,                                   -- null = 영구
  since      timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 누가 어떤 코드를 썼는지 (같은 코드 중복 사용 방지 · 환불 확인용). 탈퇴하면 함께 지워짐
create table if not exists public.trpg_redemptions (
  code    text not null references public.trpg_codes(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  at      timestamptz not null default now(),
  primary key (code, user_id)
);
create index if not exists trpg_redemptions_user_idx on public.trpg_redemptions (user_id);

-- 틀린 코드 입력 기록 (맞히기 방지, 하루 지나면 지움)
create table if not exists public.trpg_fail (
  user_id uuid not null references auth.users(id) on delete cascade,
  at      timestamptz not null default now()
);
create index if not exists trpg_fail_user_idx on public.trpg_fail (user_id, at);

do $$
declare t text;
begin
  foreach t in array array['trpg_codes','trpg_licenses','trpg_redemptions','trpg_fail'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------- 한도 ----------
create or replace function public.onote_limits()
returns json language sql immutable set search_path = '' as $$
  select json_build_object(
    'db_user',   20 * 1024 * 1024,
    'db_base',   1 * 1024 * 1024,
    'db_site',   3::bigint * 1024 * 1024 * 1024,
    'img_user',  100 * 1024 * 1024,
    'img_base',  5 * 1024 * 1024,
    'img_site',  75::bigint * 1024 * 1024 * 1024,
    'trpg_db',   20 * 1024 * 1024,     -- TRPG 기록 (기본 공간과 따로)
    'trpg_img',  200 * 1024 * 1024     -- TRPG 사진 (기본 공간과 따로)
  );
$$;

-- ---------- 이용권 확인 ----------
create or replace function public.onote_trpg_active(p_uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = '' as $$
  select p_uid is not null and exists (
    select 1 from public.trpg_licenses l where l.user_id = p_uid and (l.until is null or l.until > now()));
$$;
revoke all on function public.onote_trpg_active(uuid) from public, anon;
grant execute on function public.onote_trpg_active(uuid) to authenticated;

-- ---------- 기록: TRPG 종류 허용 + 따로 계산 ----------
alter table public.items drop constraint if exists items_type_check;
alter table public.items add constraint items_type_check check (type in
  ('folder','character','world','story','plot','memo','idea','vault','settings','stat','trpg-scn','trpg-res','trpg-log'));

create or replace function public.items_guard()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare used bigint; lim json := public.onote_limits(); total bigint; trpg boolean := new.type like 'trpg-%';
begin
  new.user_id := auth.uid();
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
  else
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  -- 크기가 늘어나는 쓰기만 검사 (삭제·축소는 항상 허용)
  if new.type <> 'vault' and not new.deleted
     and (tg_op = 'INSERT' or pg_column_size(new.data) > pg_column_size(old.data)) then
    if trpg then
      if not public.onote_trpg_active(new.user_id) then
        raise exception 'trpg_locked' using errcode = 'P0001', hint = 'TRPG 이용권이 없거나 기간이 끝났어요.';
      end if;
      select coalesce(sum(pg_column_size(i.data)), 0) into used
        from public.items i where i.user_id = new.user_id and i.id <> new.id and i.type like 'trpg-%';
      used := used + pg_column_size(new.data);
      if used > (lim->>'trpg_db')::bigint then
        raise exception 'trpg_quota' using errcode = 'P0001', hint = 'TRPG 기록 공간(20MB)을 다 썼어요.';
      end if;
      total := pg_total_relation_size('public.items');
      if total > (lim->>'db_site')::bigint then
        raise exception 'site_full' using errcode = 'P0001', hint = '사이트 전체 저장 공간이 거의 찼어요.';
      end if;
    else
      select coalesce(sum(pg_column_size(i.data)), 0) into used
        from public.items i where i.user_id = new.user_id and i.id <> new.id and i.type not like 'trpg-%';
      used := used + pg_column_size(new.data);
      if used > (lim->>'db_user')::bigint then
        raise exception 'quota_exceeded' using errcode = 'P0001', hint = 'O-note 1인당 기록 한도(20MB)를 넘었어요.';
      end if;
      if used > (lim->>'db_base')::bigint then
        total := pg_total_relation_size('public.items');
        if total > (lim->>'db_site')::bigint then
          raise exception 'site_full' using errcode = 'P0001', hint = '사이트 전체 저장 공간이 거의 찼어요.';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ---------- 사진: 't-' 파일은 TRPG 공간으로 따로 ----------
create or replace function public.onote_storage_used()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0)
    from storage.objects o
   where o.bucket_id in ('img', 'font') and o.owner_id = (select auth.uid())::text
     and not (o.bucket_id = 'img' and storage.filename(o.name) like 't-%');
$$;

create or replace function public.onote_trpg_storage_used()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata->>'size')::bigint), 0)
    from storage.objects o
   where o.bucket_id = 'img' and o.owner_id = (select auth.uid())::text and storage.filename(o.name) like 't-%';
$$;
revoke all on function public.onote_trpg_storage_used() from public, anon;
grant execute on function public.onote_trpg_storage_used() to authenticated;

create or replace function public.onote_trpg_can_upload()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.onote_trpg_active()
     and public.onote_trpg_storage_used() < (public.onote_limits()->>'trpg_img')::bigint
     and public.onote_bucket_used() < (public.onote_limits()->>'img_site')::bigint;
$$;
revoke all on function public.onote_trpg_can_upload() from public, anon;
grant execute on function public.onote_trpg_can_upload() to authenticated;

drop policy if exists "img_insert_own" on storage.objects;
create policy "img_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'img' and (storage.foldername(name))[1] = (select auth.uid())::text
              and (case when storage.filename(name) like 't-%' then public.onote_trpg_can_upload() else public.onote_can_upload() end));

create or replace function public.my_usage()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'db_bytes', (select coalesce(sum(pg_column_size(data)), 0) from public.items where user_id = (select auth.uid()) and type not like 'trpg-%'),
    'db_limit', (public.onote_limits()->>'db_user')::bigint,
    'img_bytes', public.onote_storage_used(),
    'img_count', (select count(*) from storage.objects o where o.bucket_id = 'img' and o.owner_id = (select auth.uid())::text and storage.filename(o.name) not like 't-%'),
    'img_limit', (public.onote_limits()->>'img_user')::bigint,
    'site_db_tight', pg_total_relation_size('public.items') > (public.onote_limits()->>'db_site')::bigint,
    'site_img_tight', public.onote_bucket_used() > (public.onote_limits()->>'img_site')::bigint
  );
$$;

-- ---------- 이용자 함수 ----------
create or replace function public.my_trpg()
returns json language sql stable security definer set search_path = '' as $$
  select json_build_object(
    'licensed', l.user_id is not null,
    'active', l.user_id is not null and (l.until is null or l.until > now()),
    'until', l.until,
    'since', l.since,
    'db_bytes', (select coalesce(sum(pg_column_size(data)), 0) from public.items where user_id = (select auth.uid()) and type like 'trpg-%'),
    'db_limit', (public.onote_limits()->>'trpg_db')::bigint,
    'img_bytes', public.onote_trpg_storage_used(),
    'img_limit', (public.onote_limits()->>'trpg_img')::bigint)
  from (select 1) x left join public.trpg_licenses l on l.user_id = (select auth.uid());
$$;
revoke all on function public.my_trpg() from public, anon;
grant execute on function public.my_trpg() to authenticated;

create or replace function public.redeem_trpg_code(p_code text)
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c public.trpg_codes; cur public.trpg_licenses; v text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
        new_until timestamptz;
begin
  if uid is null then raise exception 'not_authenticated'; end if;
  delete from public.trpg_fail where at < now() - interval '1 day';
  if (select count(*) from public.trpg_fail where user_id = uid and at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many' using errcode = 'P0001';
  end if;
  select * into c from public.trpg_codes where code = v for update;
  if not found or not c.active or c.used >= c.max_uses or (c.expires_at is not null and c.expires_at < now()) then
    insert into public.trpg_fail (user_id) values (uid);
    raise exception 'code_invalid' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.trpg_redemptions where code = v and user_id = uid) then
    raise exception 'code_used_by_me' using errcode = 'P0001';
  end if;
  select * into cur from public.trpg_licenses where user_id = uid for update;
  if found and cur.until is null then
    raise exception 'already_permanent' using errcode = 'P0001';
  end if;
  if c.days is null then
    new_until := null;
  else
    new_until := greatest(coalesce(cur.until, now()), now()) + make_interval(days => c.days);
  end if;
  insert into public.trpg_licenses (user_id, until) values (uid, new_until)
    on conflict (user_id) do update set until = excluded.until, updated_at = now();
  update public.trpg_codes set used = used + 1 where code = v;
  insert into public.trpg_redemptions (code, user_id) values (v, uid);
  return json_build_object('until', new_until, 'permanent', new_until is null, 'days', c.days);
end; $$;
revoke all on function public.redeem_trpg_code(text) from public, anon;
grant execute on function public.redeem_trpg_code(text) to authenticated;

-- ---------- 운영자 함수 (2단계 인증 필요) ----------
create or replace function public.admin_trpg_codes()
returns json language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_require_admin(null);
  return (select coalesce(json_agg(json_build_object('code', c.code, 'days', c.days, 'max', c.max_uses, 'used', c.used, 'note', c.note,
           'exp', c.expires_at, 'active', c.active, 'created_at', c.created_at) order by c.created_at desc), '[]'::json)
    from (select * from public.trpg_codes order by created_at desc limit 500) c);
end; $$;

-- p_count > 1 이면 랜덤 코드를 여러 개 한꺼번에 만듦 (한 사람용 코드 묶음)
create or replace function public.admin_trpg_code_create(p_code text, p_count int, p_max int, p_days int, p_expires timestamptz, p_note text)
returns json language plpgsql security definer set search_path = '' as $$
declare c text := upper(trim(coalesce(p_code, ''))); n int := greatest(1, least(coalesce(p_count, 1), 500)); out text[] := '{}'; i int;
begin
  perform public.onote_require_admin('trpg_code_create', jsonb_build_object('count', n, 'max', p_max, 'days', p_days));
  if c <> '' and n > 1 then raise exception 'code_format'; end if;
  for i in 1..n loop
    if c = '' or n > 1 then
      loop c := 'TRPG-' || public.onote_random_code(10); exit when not exists (select 1 from public.trpg_codes where code = c); end loop;
    end if;
    if c !~ '^[A-Z0-9-]{6,32}$' then raise exception 'code_format'; end if;
    if exists (select 1 from public.trpg_codes where code = c) then raise exception 'code_exists'; end if;
    insert into public.trpg_codes (code, days, max_uses, note, expires_at) values (c, p_days, greatest(1, coalesce(p_max, 1)), nullif(trim(p_note), ''), p_expires);
    out := out || c;
  end loop;
  return to_json(out);
end; $$;

create or replace function public.admin_trpg_code_update(p_code text, p_active boolean, p_max int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_require_admin('trpg_code_update', jsonb_build_object('code', p_code, 'active', p_active, 'max', p_max));
  update public.trpg_codes set active = coalesce(p_active, active), max_uses = greatest(coalesce(p_max, max_uses), used, 1)
   where code = upper(trim(p_code));
end; $$;

create or replace function public.admin_trpg_code_delete(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_require_admin('trpg_code_delete', jsonb_build_object('code', p_code));
  delete from public.trpg_codes where code = upper(trim(p_code));
end; $$;

-- 특정 이용자에게 이용권 주기/늘리기/거두기 (p_days: 양수 = 늘리기, null = 영구, 0 = 거두기)
create or replace function public.admin_trpg_grant(p_username text, p_days int)
returns json language plpgsql security definer set search_path = '' as $$
declare uid uuid; cur public.trpg_licenses; new_until timestamptz;
begin
  perform public.onote_require_admin('trpg_grant', jsonb_build_object('user', p_username, 'days', p_days));
  select id into uid from public.profiles where username = lower(trim(both '@ ' from coalesce(p_username, '')));
  if uid is null then raise exception 'user_not_found'; end if;
  if p_days = 0 then
    delete from public.trpg_licenses where user_id = uid;
    return json_build_object('removed', true);
  end if;
  select * into cur from public.trpg_licenses where user_id = uid;
  new_until := case when p_days is null then null
                    else greatest(coalesce(cur.until, now()), now()) + make_interval(days => p_days) end;
  insert into public.trpg_licenses (user_id, until) values (uid, new_until)
    on conflict (user_id) do update set until = excluded.until, updated_at = now();
  return json_build_object('until', new_until, 'permanent', new_until is null);
end; $$;

create or replace function public.admin_trpg_overview()
returns json language plpgsql security definer set search_path = '' as $$
begin
  perform public.onote_require_admin(null);
  return json_build_object(
    'active', (select count(*) from public.trpg_licenses where until is null or until > now()),
    'permanent', (select count(*) from public.trpg_licenses where until is null),
    'expired', (select count(*) from public.trpg_licenses where until is not null and until <= now()),
    'redeemed_7d', (select count(*) from public.trpg_redemptions where at > now() - interval '7 days'),
    'codes_left', (select coalesce(sum(max_uses - used), 0) from public.trpg_codes where active and (expires_at is null or expires_at > now())));
end; $$;

do $$
declare f text;
begin
  foreach f in array array['admin_trpg_codes()', 'admin_trpg_code_create(text,int,int,int,timestamptz,text)', 'admin_trpg_code_update(text,boolean,int)',
                           'admin_trpg_code_delete(text)', 'admin_trpg_grant(text,int)', 'admin_trpg_overview()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
