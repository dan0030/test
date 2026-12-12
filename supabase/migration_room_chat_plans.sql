-- 공동작업실: 채팅 읽음 표시 · 채팅 알림(방별 끄기) · 마감별 참여자 진행 계획
-- migration_room_routines.sql 다음에 실행하세요.

-- ---------- 1) 채팅 읽음 ----------
-- 전체 채팅: 참여자마다 어디까지 읽었는지(room_members.last_read) / 1:1: 상대가 어디까지 읽었는지(room_dm_read)
create or replace function public.room_chat_reads(p_room text, p_peer uuid default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  if p_peer is null then
    return (select coalesce(json_agg(json_build_object('user', m.user_id, 'nick', m.nick, 'read', m.last_read)), '[]'::json)
      from public.room_members m where m.room_id = p_room);
  end if;
  -- 1:1은 상대가 나와의 대화를 어디까지 읽었는지만
  return json_build_object('peer_read', coalesce((select r.last_read from public.room_dm_read r
    where r.room_id = p_room and r.user_id = p_peer and r.peer = uid), 0));
end; $$;

-- ---------- 2) 채팅 알림 끄기 (작업실 전체 / 전체 채팅 / 1:1 상대별) ----------
alter table public.room_members add column if not exists chat_mute jsonb not null default '{}'::jsonb;

create or replace function public.room_chat_mutes(p_room text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select chat_mute from public.room_members where room_id = p_room and user_id = uid);
end; $$;

-- p_target: 'all'(이 작업실 채팅 전부) · 'group'(전체 채팅) · 상대 사용자 ID(그 사람과의 1:1)
create or replace function public.room_chat_mute_set(p_room text, p_target text, p_mute boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); cur jsonb; dm jsonb;
begin
  select chat_mute into cur from public.room_members where room_id = p_room and user_id = uid;
  cur := coalesce(cur, '{}'::jsonb);
  if p_target in ('all', 'group') then
    cur := case when p_mute then cur || jsonb_build_object(p_target, true) else cur - p_target end;
  elsif p_target ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    dm := coalesce(cur->'dm', '{}'::jsonb);
    dm := case when p_mute then dm || jsonb_build_object(p_target, true) else dm - p_target end;
    -- 나간 사람 정리 (최대 50명)
    if (select count(*) from jsonb_object_keys(dm)) > 50 then raise exception 'room_bad_value'; end if;
    cur := case when dm = '{}'::jsonb then cur - 'dm' else cur || jsonb_build_object('dm', dm) end;
  else
    raise exception 'room_bad_value';
  end if;
  update public.room_members set chat_mute = cur where room_id = p_room and user_id = uid;
  return cur;
end; $$;

-- 내 모든 작업실의 새 메시지 (알림용). p_after가 없으면 지금 마지막 번호만 돌려줌
-- 내가 보낸 것·이미 읽은 것·알림을 끈 방은 빼고, 커서(max)는 그래도 앞으로 옮김
create or replace function public.room_chat_new(p_after bigint default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); mx bigint;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select max(c.id) into mx from public.room_chat c
   where c.room_id in (select room_id from public.room_members where user_id = uid)
     and c.id > coalesce(p_after, 0) and (c.to_user is null or c.to_user = uid or c.user_id = uid);
  if p_after is null then return json_build_object('max', coalesce(mx, 0), 'items', '[]'::json); end if;
  return json_build_object('max', coalesce(mx, p_after), 'items', (select coalesce(json_agg(x order by x.id), '[]'::json) from (
    select c.id, c.room_id as room, r.name as room_name, public.onote_room_nick(c.room_id, c.user_id) as nick,
      left(c.body, 140) as body, c.to_user is not null as dm, c.user_id as "user"
      from public.room_chat c
      join public.room_members m on m.room_id = c.room_id and m.user_id = uid
      join public.rooms r on r.id = c.room_id
     where c.id > p_after and c.user_id is distinct from uid and c.user_id is not null
       and (c.to_user is null or c.to_user = uid)
       and not coalesce((m.chat_mute->>'all')::boolean, false)
       and case when c.to_user is null
             then not coalesce((m.chat_mute->>'group')::boolean, false) and c.id > m.last_read
             else not coalesce((m.chat_mute->'dm'->>c.user_id::text)::boolean, false)
                  and c.id > coalesce((select d.last_read from public.room_dm_read d where d.room_id = c.room_id and d.user_id = uid and d.peer = c.user_id), 0)
           end
     order by c.id limit 20) x));
end; $$;

-- ---------- 3) 마감별 참여자 진행 계획 (각자 자기 것만 고침) ----------
create table if not exists public.room_deadline_plans (
  deadline_id uuid not null references public.room_deadlines(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  status      text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and octet_length(items::text) <= 30000),
  updated_at  timestamptz not null default now(),
  primary key (deadline_id, user_id)
);
alter table public.room_deadline_plans enable row level security;
alter table public.room_deadline_plans force row level security;
revoke all on public.room_deadline_plans from public, anon, authenticated;

-- 마감 목록 + 참여자별 계획
create or replace function public.room_deadlines(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return (select coalesce(json_agg(json_build_object('id', d.id, 'title', d.title, 'due', d.due, 'note', d.note, 'done', d.done,
      'by', public.onote_room_nick(p_room, d.created_by), 'mine', d.created_by = uid, 'done_at', d.done_at,
      'plans', (select coalesce(json_agg(json_build_object('user', p.user_id, 'nick', public.onote_room_nick(p_room, p.user_id),
          'mine', p.user_id = uid, 'status', p.status, 'items', p.items, 'at', p.updated_at) order by p.user_id <> uid, p.updated_at), '[]'::json)
        from public.room_deadline_plans p where p.deadline_id = d.id))
      order by d.done, d.due, d.created_at), '[]'::json)
    from public.room_deadlines d where d.room_id = p_room);
end; $$;

-- 내 계획 저장. 항목: [{id, t(할 일), d(날짜, 선택), done}] 최대 50개
create or replace function public.room_deadline_plan_set(p_deadline uuid, p_status text, p_items jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare rid text; uid uuid; clean jsonb;
begin
  select room_id into rid from public.room_deadlines where id = p_deadline;
  if rid is null then raise exception 'room_deadline_not_found'; end if;
  uid := public.onote_room_need(rid);
  if coalesce(p_status, 'todo') not in ('todo', 'doing', 'done') then raise exception 'room_bad_value'; end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_items, '[]'::jsonb)) > 50 then raise exception 'room_plan_limit'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', left(coalesce(e->>'id', gen_random_uuid()::text), 40),
      't', left(trim(e->>'t'), 200),
      'd', case when coalesce(e->>'d', '') ~ '^\d{4}-\d{2}-\d{2}$' then e->>'d' else '' end,
      'done', coalesce((e->>'done')::boolean, false)) order by o), '[]'::jsonb)
    into clean
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as a(e, o)
   where jsonb_typeof(e) = 'object' and coalesce(trim(e->>'t'), '') <> '';
  insert into public.room_deadline_plans (deadline_id, user_id, status, items, updated_at)
    values (p_deadline, uid, coalesce(p_status, 'todo'), clean, now())
  on conflict (deadline_id, user_id) do update set status = excluded.status, items = excluded.items, updated_at = now();
end; $$;

create or replace function public.room_deadline_plan_clear(p_deadline uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_deadline_plans where deadline_id = p_deadline and user_id = auth.uid();
end; $$;

-- 나가거나 내보내진 사람의 루틴·계획도 정리 (기존 정리에 더함)
create or replace function public.onote_room_member_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_wish_marks m using public.room_wishes w
   where m.wish_id = w.id and w.room_id = old.room_id and m.user_id = old.user_id;
  delete from public.room_routines where room_id = old.room_id and user_id = old.user_id;
  delete from public.room_deadline_plans p using public.room_deadlines d
   where p.deadline_id = d.id and d.room_id = old.room_id and p.user_id = old.user_id;
  return old;
end; $$;
revoke all on function public.onote_room_member_gone() from public, anon, authenticated;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array['room_chat_reads(text,uuid)', 'room_chat_mutes(text)', 'room_chat_mute_set(text,text,boolean)',
    'room_chat_new(bigint)', 'room_deadlines(text)', 'room_deadline_plan_set(uuid,text,jsonb)', 'room_deadline_plan_clear(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
