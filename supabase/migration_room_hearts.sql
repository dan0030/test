-- =====================================================================
-- 공동작업실: 글·사진에 하트
--  (migration_room_ssul_archive.sql 다음에 실행. 여러 번 실행해도 안전)
--  - 다른 참여자가 올린 글과 사진에 한 사람이 하나씩 하트를 누를 수 있음 (내가 올린 것에는 못 누름)
--  - 하트 수와 누른 사람 닉네임은 그 글을 볼 수 있는 참여자에게만 보임
--  - 비밀번호 글은 비밀번호를 아는 사람만 누를 수 있음
--  - 글·사진이 지워지거나 참여자가 나가면 하트도 함께 정리됨
--  - 새 표 하나와 함수만 더하고, 기존 표·자료·함수는 바꾸지 않음
-- =====================================================================

create table if not exists public.room_hearts (
  room_id    text not null,
  user_id    uuid not null,
  post_id    uuid references public.room_posts(id) on delete cascade,
  photo_id   text check (char_length(photo_id) between 1 and 64),  -- room_photos.photos 안의 사진 id
  created_at timestamptz not null default now(),
  check (num_nonnulls(post_id, photo_id) = 1),
  foreign key (room_id, user_id) references public.room_members (room_id, user_id) on delete cascade
);
create unique index if not exists room_hearts_post on public.room_hearts (post_id, user_id) where post_id is not null;
create unique index if not exists room_hearts_photo on public.room_hearts (room_id, photo_id, user_id) where photo_id is not null;
create index if not exists room_hearts_member on public.room_hearts (room_id, user_id);
alter table public.room_hearts enable row level security;
alter table public.room_hearts force row level security;
revoke all on public.room_hearts from public, anon, authenticated;

-- ---------- 읽기 ----------
-- { posts: { 글id: {n, me, names} }, photos: { 사진id: {n, me, names} } } (하트가 하나도 없는 것은 빠짐)
create or replace function public.room_hearts(p_room text)
returns json language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room);
begin
  return json_build_object(
    'posts', (select coalesce(json_object_agg(x.post_id, x.h), '{}'::json) from (
        select h.post_id, json_build_object('n', count(*), 'me', bool_or(h.user_id = uid), 'names', json_agg(m.nick order by h.created_at)) as h
          from public.room_hearts h
          join public.room_members m on m.room_id = h.room_id and m.user_id = h.user_id
          join public.room_posts p on p.id = h.post_id
         where h.room_id = p_room and public.onote_room_post_visible(p)
         group by h.post_id) x),
    'photos', (select coalesce(json_object_agg(x.photo_id, x.h), '{}'::json) from (
        select h.photo_id, json_build_object('n', count(*), 'me', bool_or(h.user_id = uid), 'names', json_agg(m.nick order by h.created_at)) as h
          from public.room_hearts h
          join public.room_members m on m.room_id = h.room_id and m.user_id = h.user_id
         where h.room_id = p_room and h.photo_id is not null
         group by h.photo_id) x));
end; $$;

-- ---------- 누르기 / 취소 ----------
-- p_kind: 'post' | 'photo'. p_on: true 누르기, false 취소. 돌려주는 값은 누른 뒤의 {n, me, names}
create or replace function public.room_heart_set(p_room text, p_kind text, p_id text, p_on boolean, p_pw text default null)
returns json language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := public.onote_room_need(p_room); p public.room_posts; ph jsonb; pid uuid; fid text;
begin
  if p_kind = 'post' then
    p := public.onote_room_comment_post(p_id::uuid, p_pw);  -- 볼 수 있는 글인지, 비밀번호가 맞는지 확인
    if p.room_id <> p_room then raise exception 'room_post_not_found'; end if;
    if p.author = uid then raise exception 'room_heart_own'; end if;
    pid := p.id;
  elsif p_kind = 'photo' then
    select x into ph from public.room_photos r, jsonb_array_elements(r.photos) x where r.room_id = p_room and x->>'id' = p_id limit 1;
    if ph is null then raise exception 'room_photo_not_found'; end if;
    if ph->>'by' = uid::text then raise exception 'room_heart_own'; end if;  -- 예전 사진은 올린 사람 기록이 없어 누구나 누를 수 있음
    fid := p_id;
  else
    raise exception 'room_bad_value';
  end if;
  if coalesce(p_on, false) then
    insert into public.room_hearts (room_id, user_id, post_id, photo_id) values (p_room, uid, pid, fid) on conflict do nothing;
  else
    delete from public.room_hearts where room_id = p_room and user_id = uid and (post_id = pid or photo_id = fid);
  end if;
  return (select json_build_object('n', count(*), 'me', coalesce(bool_or(h.user_id = uid), false), 'names', coalesce(json_agg(m.nick order by h.created_at), '[]'::json))
            from public.room_hearts h join public.room_members m on m.room_id = h.room_id and m.user_id = h.user_id
           where h.room_id = p_room and (h.post_id = pid or h.photo_id = fid));
end; $$;

-- ---------- 지운 사진의 하트 정리 ----------
create or replace function public.onote_room_photo_hearts()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.room_hearts h where h.room_id = new.room_id and h.photo_id is not null
    and not exists (select 1 from jsonb_array_elements(new.photos) x where x->>'id' = h.photo_id);
  return new;
end; $$;
revoke all on function public.onote_room_photo_hearts() from public, anon, authenticated;
drop trigger if exists room_photo_hearts on public.room_photos;
create trigger room_photo_hearts after update of photos on public.room_photos for each row execute function public.onote_room_photo_hearts();

-- ---------- 권한 ----------
do $$ declare f text; begin
  foreach f in array array['room_hearts(text)', 'room_heart_set(text,text,text,boolean,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
