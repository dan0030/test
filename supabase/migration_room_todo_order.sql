-- 공동작업실 매일 투두: 내 투두·루틴 고치기 + 끌어서 순서 바꾸기
-- migration_room_folder_admins.sql 다음에 실행하세요. (여러 번 실행해도 괜찮아요)
-- 순서는 사람마다 따로: 내가 정한 순서는 내 목록에만 적용돼요.
-- 순서를 정한 적 없는 항목(pos 없음)은 예전처럼 루틴 먼저, 만든 순서대로 맨 뒤에 붙어요.

alter table public.room_todos    add column if not exists pos integer;
alter table public.room_routines add column if not exists pos integer;

-- 투두 목록: 내가 정한 순서(pos) → 루틴 먼저 → 만든 순서
create or replace function public.room_todos(p_room text, p_day date)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(x.j order by x.p nulls last, x.r desc, x.c), '[]'::json) from (
    select json_build_object('id', r.id, 'body', r.body, 'routine', true, 'dows', r.dows,
        'done', exists (select 1 from public.room_routine_done d where d.routine_id = r.id and d.day = p_day),
        'user', r.user_id, 'nick', public.onote_room_nick(p_room, r.user_id), 'mine', r.user_id = uid) j, r.pos p, true r, r.created_at c
      from public.room_routines r
     where r.room_id = p_room and r.start_day <= p_day and (r.end_day is null or p_day <= r.end_day)
       and (cardinality(r.dows) = 0 or extract(dow from p_day)::smallint = any (r.dows))
    union all
    select json_build_object('id', t.id, 'body', t.body, 'routine', false, 'done', t.done, 'user', t.user_id,
        'nick', public.onote_room_nick(p_room, t.user_id), 'mine', t.user_id = uid), t.pos, false, t.created_at
      from public.room_todos t where t.room_id = p_room and t.day = p_day) x);
end; $$;

-- 내 투두·루틴 순서 저장: p_ids 는 그날 내 목록에 보이는 순서 그대로 (투두·루틴 섞여 있어도 됨)
create or replace function public.room_todo_reorder(p_room text, p_day date, p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  if cardinality(coalesce(p_ids, '{}')) > 200 then raise exception 'room_bad_input'; end if;
  update public.room_todos t set pos = a.o
    from unnest(p_ids) with ordinality as a(id, o)
   where t.id = a.id and t.room_id = p_room and t.user_id = uid and t.day = p_day;
  update public.room_routines r set pos = a.o
    from unnest(p_ids) with ordinality as a(id, o)
   where r.id = a.id and r.room_id = p_room and r.user_id = uid;
end; $$;

-- 내 루틴 고치기: 내용·요일 (체크 기록은 그대로)
create or replace function public.room_routine_edit(p_id uuid, p_body text, p_dows smallint[])
returns void language plpgsql security definer set search_path = '' as $$
declare ds smallint[];
begin
  if nullif(trim(coalesce(p_body, '')), '') is null then raise exception 'room_bad_input'; end if;
  if not exists (select 1 from public.room_routines where id = p_id and user_id = auth.uid()) then raise exception 'room_no_edit'; end if;
  select coalesce(array_agg(distinct v order by v), '{}') into ds from unnest(coalesce(p_dows, '{}')) v where v between 0 and 6;
  if cardinality(ds) = 7 then ds := '{}'; end if;
  update public.room_routines set body = left(trim(p_body), 200), dows = ds where id = p_id and user_id = auth.uid();
end; $$;

do $$ declare f text; begin
  foreach f in array array['room_todos(text,date)', 'room_todo_reorder(text,date,uuid[])', 'room_routine_edit(uuid,text,smallint[])'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
