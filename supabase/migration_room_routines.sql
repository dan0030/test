-- 공동작업실 매일 투두: 반복 일정(루틴)
-- migration_room_lock_photos.sql 다음에 실행하세요.
-- 루틴은 시작한 날부터 매일(또는 고른 요일마다) 투두 목록에 나타나고, 체크는 날짜마다 따로 기록돼요.

create table if not exists public.room_routines (
  id         uuid primary key default gen_random_uuid(),
  room_id    text not null references public.rooms(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 200),
  dows       smallint[] not null default '{}',  -- 0=일 … 6=토, 비어 있으면 매일
  start_day  date not null,
  end_day    date,                                -- 그만둔 날의 전날 (null = 계속)
  created_at timestamptz not null default now()
);
create index if not exists room_routines_room on public.room_routines (room_id, user_id);

create table if not exists public.room_routine_done (
  routine_id uuid not null references public.room_routines(id) on delete cascade,
  day        date not null,
  primary key (routine_id, day)
);

do $$ declare t text; begin
  foreach t in array array['room_routines', 'room_routine_done'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- 투두 목록: 그날의 루틴(먼저) + 그날의 투두
create or replace function public.room_todos(p_room text, p_day date)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(x.j order by x.r desc, x.c), '[]'::json) from (
    select json_build_object('id', r.id, 'body', r.body, 'routine', true, 'dows', r.dows,
        'done', exists (select 1 from public.room_routine_done d where d.routine_id = r.id and d.day = p_day),
        'user', r.user_id, 'nick', public.onote_room_nick(p_room, r.user_id), 'mine', r.user_id = uid) j, true r, r.created_at c
      from public.room_routines r
     where r.room_id = p_room and r.start_day <= p_day and (r.end_day is null or p_day <= r.end_day)
       and (cardinality(r.dows) = 0 or extract(dow from p_day)::smallint = any (r.dows))
    union all
    select json_build_object('id', t.id, 'body', t.body, 'routine', false, 'done', t.done, 'user', t.user_id,
        'nick', public.onote_room_nick(p_room, t.user_id), 'mine', t.user_id = uid), false, t.created_at
      from public.room_todos t where t.room_id = p_room and t.day = p_day) x);
end; $$;

-- 루틴 추가 (p_day 부터 시작)
create or replace function public.room_routine_add(p_room text, p_day date, p_body text, p_dows smallint[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); nid uuid; ds smallint[];
begin
  if nullif(trim(coalesce(p_body, '')), '') is null then raise exception 'room_bad_input'; end if;
  if (select count(*) from public.room_routines where room_id = p_room and user_id = uid and end_day is null) >= 30 then raise exception 'room_routine_limit'; end if;
  select coalesce(array_agg(distinct v order by v), '{}') into ds from unnest(coalesce(p_dows, '{}')) v where v between 0 and 6;
  if cardinality(ds) = 7 then ds := '{}'; end if;
  insert into public.room_routines (room_id, user_id, body, dows, start_day)
    values (p_room, uid, left(trim(p_body), 200), ds, p_day) returning id into nid;
  return nid;
end; $$;

-- 루틴 체크 (그날만)
create or replace function public.room_routine_check(p_id uuid, p_day date, p_done boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.room_routines where id = p_id and user_id = auth.uid()) then raise exception 'room_no_edit'; end if;
  if p_done then
    insert into public.room_routine_done (routine_id, day) values (p_id, p_day) on conflict do nothing;
  else
    delete from public.room_routine_done where routine_id = p_id and day = p_day;
  end if;
  delete from public.room_routine_done where routine_id = p_id and day < current_date - 366;
end; $$;

-- 루틴 그만두기: p_day 부터 안 보임 (지난 날 기록은 남김). 시작 전이면 아예 지움
create or replace function public.room_routine_stop(p_id uuid, p_day date)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.room_routines;
begin
  select * into r from public.room_routines where id = p_id and user_id = auth.uid();
  if not found then return; end if;
  if p_day <= r.start_day then delete from public.room_routines where id = p_id;
  else update public.room_routines set end_day = least(coalesce(end_day, p_day - 1), p_day - 1) where id = p_id; end if;
  -- 끝난 지 1년 지난 루틴 정리
  delete from public.room_routines where room_id = r.room_id and end_day < current_date - 366;
end; $$;

-- 나가거나 내보내진 사람의 루틴도 정리 (기존 정리에 더함)
create or replace function public.onote_room_member_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_wish_marks m using public.room_wishes w
   where m.wish_id = w.id and w.room_id = old.room_id and m.user_id = old.user_id;
  delete from public.room_routines where room_id = old.room_id and user_id = old.user_id;
  return old;
end; $$;
revoke all on function public.onote_room_member_gone() from public, anon, authenticated;

do $$ declare f text; begin
  foreach f in array array['room_todos(text,date)', 'room_routine_add(text,date,text,smallint[])',
    'room_routine_check(uuid,date,boolean)', 'room_routine_stop(uuid,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
