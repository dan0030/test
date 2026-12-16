-- 공동작업실 글 코멘트: 답글에 답글을 계속 달 수 있게 (단계 제한 없음)
-- migration_room_comments.sql 다음에 실행하세요. (여러 번 실행해도 괜찮아요)
-- 표는 그대로이고, 답글 달기·지우기 함수 두 개만 바꿔요.

-- ---------- 답글 달기: 고른 코멘트 바로 아래에 달림 (예전처럼 맨 위 코멘트로 올리지 않음) ----------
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
  end if;
  insert into public.room_comments (post_id, room_id, parent_id, author, body)
    values (p.id, p.room_id, p_parent, uid, b) returning id into nid;
  return nid;
end; $$;

-- ---------- 지우기: 쓴 사람, 글쓴이, 작업실 주인 ----------
-- 아래에 답글이 하나라도 있으면 '지운 코멘트'로 자리만 남김.
-- 마지막 답글이 지워지면, 자리만 남아 있던 위쪽 코멘트들도 차례로 정리.
create or replace function public.room_comment_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); c public.room_comments; pa uuid; up uuid; nxt uuid;
begin
  select * into c from public.room_comments where id = p_id;
  if c.id is null then return; end if;
  perform public.onote_room_need(c.room_id);
  select author into pa from public.room_posts where id = c.post_id;
  if c.author is distinct from uid and pa is distinct from uid and public.onote_room_role(c.room_id) <> 'owner' then raise exception 'room_no_edit'; end if;
  if exists (select 1 from public.room_comments where parent_id = c.id) then
    update public.room_comments set deleted = true, body = '' where id = c.id;
    return;
  end if;
  delete from public.room_comments where id = c.id;
  up := c.parent_id;
  while up is not null loop
    select r.parent_id into nxt from public.room_comments r
      where r.id = up and r.deleted and not exists (select 1 from public.room_comments x where x.parent_id = r.id);
    exit when not found;
    delete from public.room_comments where id = up;
    up := nxt;
  end loop;
end; $$;

do $$ declare f text; begin
  foreach f in array array['room_comment_add(uuid,text,uuid,text)', 'room_comment_delete(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
