-- =====================================================================
-- 뷰어 링크 (짧은 공유 링크)
--  - 문서를 공유하면 그 순간의 '보기용 사본(HTML)'을 서버에 저장하고 8자리 짧은 주소를 만듦
--    예: https://www.o-note.net/#/v/AbCd1234
--  - 링크를 아는 사람은 로그인 없이 읽기만 가능 (get_share). 원본 문서·다른 기록에는 접근 못 함
--  - 만들기·업데이트·공유 중지는 본인만 (함수 안에서 auth.uid()로 확인)
--  - 표는 RLS 강제 + 정책 없음 → 브라우저에서 직접 읽기/쓰기 불가, 함수로만
-- =====================================================================
create table if not exists public.shares (
  id         text primary key check (id ~ '^[A-Za-z0-9]{8}$'),
  user_id    uuid not null references auth.users(id) on delete cascade,
  item_id    uuid not null,
  kind       text not null check (kind in ('wiki', 'story', 'ssul')),
  title      text not null default '' check (char_length(title) <= 200),
  html       text not null check (octet_length(html) <= 4 * 1024 * 1024),
  views      int  not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, item_id)
);
alter table public.shares enable row level security;
alter table public.shares force row level security;
revoke all on public.shares from public, anon, authenticated;

-- 8자리 영문·숫자 (62가지 글자, 치우침 없이)
create or replace function public.onote_short_id()
returns text language plpgsql volatile set search_path = '' as $$
declare a text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; r text := ''; b int;
begin
  while length(r) < 8 loop
    b := get_byte(extensions.gen_random_bytes(1), 0);
    if b < 248 then r := r || substr(a, (b % 62) + 1, 1); end if;
  end loop;
  return r;
end; $$;
revoke all on function public.onote_short_id() from public, anon, authenticated;

-- 공유 만들기 / 지금 내용으로 업데이트 (같은 문서는 같은 링크 유지)
create or replace function public.share_upsert(p_item uuid, p_kind text, p_title text, p_html text)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); sid text; total bigint;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.items where id = p_item and user_id = uid and not deleted) then raise exception 'not_found'; end if;
  if octet_length(coalesce(p_html, '')) > 4 * 1024 * 1024 then raise exception 'share_too_big'; end if;
  select id into sid from public.shares where user_id = uid and item_id = p_item;
  if sid is null then
    if (select count(*) from public.shares where user_id = uid) >= 100 then raise exception 'share_limit'; end if;
  end if;
  select coalesce(sum(octet_length(html)), 0) into total from public.shares where user_id = uid and item_id <> p_item;
  if total + octet_length(p_html) > 30 * 1024 * 1024 then raise exception 'share_space'; end if;
  if sid is null then
    loop
      sid := public.onote_short_id();
      exit when not exists (select 1 from public.shares where id = sid);
    end loop;
    insert into public.shares (id, user_id, item_id, kind, title, html) values (sid, uid, p_item, p_kind, left(coalesce(p_title, ''), 200), p_html);
  else
    update public.shares set kind = p_kind, title = left(coalesce(p_title, ''), 200), html = p_html, updated_at = now() where id = sid;
  end if;
  return sid;
end; $$;

create or replace function public.share_delete(p_item uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.shares where user_id = auth.uid() and item_id = p_item;
$$;

create or replace function public.my_shares()
returns json language sql stable security definer set search_path = '' as $$
  select coalesce(json_agg(json_build_object('id', id, 'item_id', item_id, 'kind', kind, 'title', title, 'views', views,
         'bytes', octet_length(html), 'created_at', created_at, 'updated_at', updated_at) order by updated_at desc), '[]'::json)
    from public.shares where user_id = auth.uid() and auth.uid() is not null;
$$;

-- 링크로 보기 (로그인 없이). 본문 사본과 제목만 돌려주고, 누가 공유했는지는 알려주지 않음
create or replace function public.get_share(p_id text)
returns json language plpgsql security definer set search_path = '' as $$
declare s public.shares;
begin
  if p_id !~ '^[A-Za-z0-9]{8}$' then return null; end if;
  update public.shares set views = views + 1 where id = p_id returning * into s;
  if not found then return null; end if;
  return json_build_object('title', s.title, 'kind', s.kind, 'html', s.html, 'updated_at', s.updated_at);
end; $$;

-- 탈퇴·문서 삭제 시 정리: 원본 기록이 지워지면 공유도 같이 사라지게
create or replace function public.onote_share_cleanup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'DELETE') or (new.deleted and not old.deleted) then
    delete from public.shares where item_id = old.id and user_id = old.user_id;
  end if;
  return null;
end; $$;
revoke all on function public.onote_share_cleanup() from public, anon, authenticated;
drop trigger if exists items_share_cleanup on public.items;
create trigger items_share_cleanup after update of deleted or delete on public.items
  for each row execute function public.onote_share_cleanup();

do $$
declare f text;
begin
  foreach f in array array['share_upsert(uuid,text,text,text)', 'share_delete(uuid)', 'my_shares()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.get_share(text) from public;
grant execute on function public.get_share(text) to anon, authenticated;
