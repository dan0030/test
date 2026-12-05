-- 공동작업실: 글마다 참여자 모두가 보는 코멘트 + 답글, 글별 코멘트 막기
-- migration_room_chat_plans.sql 다음에 실행하세요. (여러 번 실행해도 괜찮아요)

-- ---------- 표 ----------
alter table public.room_posts add column if not exists comments_off boolean not null default false;

-- 잠긴 폴더 안 글이어도 코멘트 막기/풀기만 바꾸는 건 허용 (나머지는 migration_room_lock_photos.sql 과 같음)
create or replace function public.onote_room_post_lock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'comments_off') = (to_jsonb(old) - 'comments_off') then return new; end if;
  if new.folder_id is not null and auth.uid() is not null and not public.onote_pfolder_can_edit(new.folder_id) then
    raise exception 'room_folder_locked';
  end if;
  return new;
end; $$;
revoke all on function public.onote_room_post_lock() from public, anon, authenticated;

create table if not exists public.room_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.room_posts(id) on delete cascade,
  room_id    text not null references public.rooms(id) on delete cascade,
  parent_id  uuid references public.room_comments(id) on delete cascade,  -- 답글이면 원래 코멘트 (한 단계만)
  author     uuid references auth.users(id) on delete set null,
  body       text not null default '' check (char_length(body) <= 2000),
  deleted    boolean not null default false,  -- 답글이 달린 코멘트를 지우면 '지운 코멘트'로 자리만 남김
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);
create index if not exists room_comments_post on public.room_comments (post_id, created_at);
alter table public.room_comments enable row level security;
alter table public.room_comments force row level security;
revoke all on public.room_comments from public, anon, authenticated;

-- 이 글의 코멘트를 볼 수 있는지 확인하고 글을 돌려줌 (비밀번호 글은 비밀번호가 맞아야 함)
create or replace function public.onote_room_comment_post(p_post uuid, p_pw text)
returns public.room_posts language plpgsql volatile security definer set search_path = '' as $$
declare p public.room_posts; st text;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  perform public.onote_room_need(p.room_id);
  st := public.onote_room_pw_ok(p, p_pw);
  if st = 'private' then raise exception 'room_post_not_found'; end if;
  if st <> 'ok' then raise exception 'room_post_locked'; end if;
  return p;
end; $$;
revoke all on function public.onote_room_comment_post(uuid, text) from public, anon, authenticated;

-- ---------- 읽기 ----------
-- { off: 막혔는지, can_lock: 막기/풀기 가능(글쓴이·작업실 주인), items: [...] }
create or replace function public.room_comments(p_post uuid, p_pw text default null)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts; boss boolean;
begin
  p := public.onote_room_comment_post(p_post, p_pw);
  boss := p.author = uid or public.onote_room_role(p.room_id) = 'owner';
  return json_build_object('off', p.comments_off, 'can_lock', boss,
    'items', (select coalesce(json_agg(json_build_object(
        'id', c.id, 'parent', c.parent_id, 'author', case when c.deleted then '' else public.onote_room_nick(c.room_id, c.author) end,
        'mine', c.author = uid and not c.deleted, 'is_post_author', c.author = p.author,
        'body', case when c.deleted then '' else c.body end, 'deleted', c.deleted,
        'at', c.created_at, 'edited', c.edited_at,
        'can_del', not c.deleted and (c.author = uid or boss)) order by c.created_at), '[]'::json)
      from public.room_comments c where c.post_id = p.id));
end; $$;

-- ---------- 쓰기 ----------
create or replace function public.room_comment_add(p_post uuid, p_body text, p_parent uuid default null, p_pw text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts; par public.room_comments; nid uuid; b text := trim(coalesce(p_body, ''));
begin
  p := public.onote_room_comment_post(p_post, p_pw);
  if p.comments_off then raise exception 'room_comments_off'; end if;
  if b = '' then raise exception 'room_bad_value'; end if;
  if char_length(b) > 2000 then raise exception 'too_big'; end if;
  if (select count(*) from public.room_comments where post_id = p.id) >= 1000 then raise exception 'room_comment_limit'; end if;
  if p_parent is not null then
    select * into par from public.room_comments where id = p_parent and post_id = p.id;
    if par.id is null then raise exception 'room_comment_not_found'; end if;
    -- 답글의 답글은 같은 코멘트 아래로 (한 단계만)
    if par.parent_id is not null then p_parent := par.parent_id; end if;
  end if;
  insert into public.room_comments (post_id, room_id, parent_id, author, body)
    values (p.id, p.room_id, p_parent, uid, b) returning id into nid;
  return nid;
end; $$;

-- 고치기: 쓴 사람만
create or replace function public.room_comment_edit(p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c public.room_comments; b text := trim(coalesce(p_body, ''));
begin
  select * into c from public.room_comments where id = p_id;
  if c.id is null or c.deleted then raise exception 'room_comment_not_found'; end if;
  perform public.onote_room_need(c.room_id);
  if c.author is distinct from uid then raise exception 'room_no_edit'; end if;
  if b = '' then raise exception 'room_bad_value'; end if;
  if char_length(b) > 2000 then raise exception 'too_big'; end if;
  update public.room_comments set body = b, edited_at = now() where id = c.id;
end; $$;

-- 지우기: 쓴 사람, 글쓴이, 작업실 주인. 답글이 달려 있으면 자리만 남김
create or replace function public.room_comment_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c public.room_comments; pa uuid;
begin
  select * into c from public.room_comments where id = p_id;
  if c.id is null then return; end if;
  perform public.onote_room_need(c.room_id);
  select author into pa from public.room_posts where id = c.post_id;
  if c.author is distinct from uid and pa is distinct from uid and public.onote_room_role(c.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  if exists (select 1 from public.room_comments where parent_id = c.id and not deleted) then
    update public.room_comments set deleted = true, body = '' where id = c.id;
  else
    delete from public.room_comments where id = c.id;
    -- 지운 답글이 마지막이었으면 자리만 남아 있던 원래 코멘트도 정리
    if c.parent_id is not null then
      delete from public.room_comments r where r.id = c.parent_id and r.deleted
        and not exists (select 1 from public.room_comments x where x.parent_id = r.id);
    end if;
  end if;
end; $$;

-- 코멘트 막기/풀기: 글쓴이 또는 작업실 주인 (이미 달린 코멘트는 그대로 보임)
create or replace function public.room_comments_lock(p_post uuid, p_off boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.room_posts;
begin
  select * into p from public.room_posts where id = p_post;
  if p.id is null then raise exception 'room_post_not_found'; end if;
  perform public.onote_room_need(p.room_id);
  if p.author is distinct from uid and public.onote_room_role(p.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  update public.room_posts set comments_off = coalesce(p_off, false) where id = p.id;
end; $$;

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array['room_comments(uuid,text)', 'room_comment_add(uuid,text,uuid,text)', 'room_comment_edit(uuid,text)',
    'room_comment_delete(uuid)', 'room_comments_lock(uuid,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
