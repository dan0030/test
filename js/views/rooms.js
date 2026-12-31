// 공동작업실: 여러 명이 함께 쓰는 작업실 (개인 작업실과 따로 저장됨)
// - 작업실 주인이 만든 참여 코드로 들어옴. 참여자끼리만 내용이 보임
// - 글: 공개 / 비공개(쓴 사람 + 폴더 관리자) / 비밀번호, 편집: 쓴 사람만 / 참여자 모두
// - 마감 트래커 · 매일 투두 · 채팅
// 데이터는 모두 서버 함수(RPC)로만 주고받음 (supabase/migration_rooms.sql)
import { store } from '../store.js';
import * as Notify from '../notify.js';
import { icon, esc, emptyState, toast, timeAgo, confirmBox, modal, debounce, TYPES } from '../ui.js';
import { pageHead } from '../common.js';
import { richToolsHTML, bindRich, cleanRichHtml } from '../form.js';
import { removeRoomFolder } from '../images.js';
import { renderRoomFolders, renderRoomFolderPage, renderRoomPhotos, renderRoomSsulArchive } from './room-folder.js';
import { mountRoomDoc, EDITOR_KINDS } from './room-docs.js';
import { renderRoomWishes } from './room-wishes.js';
import { dropPostLinks, dropRoomLinks, dropMissingRooms } from './room-link.js';
import { mountRoomComments } from './room-comments.js';
import { mountPostHeart } from './room-hearts.js';
import { rpc, prefetchRoom, rememberRoom, recalledRoom, forgetRoom } from './room-rpc.js';
import { attachListDrag, dragHandle } from '../listdrag.js';
import { colorPick, bindColorPick, pickedColor, normHex } from '../colors.js';

const sb = () => store.sb;
const cloud = () => store.mode === 'cloud' && !!sb();
const pwMemo = new Map(); // 이번 접속 동안 입력한 글 비밀번호 (저장하지 않음)
const COLORS = ['#7c6cf0', '#ef6f8f', '#f29b4b', '#e3b93c', '#4cb782', '#3fa7d6', '#8a8fa3'];

const ERR = {
  room_not_member: '이 작업실에 참여하고 있지 않아요.',
  room_owner_only: '작업실 주인만 할 수 있어요.',
  room_bad_code: '참여 코드가 맞지 않거나, 지금은 참여를 받지 않는 작업실이에요.',
  room_own_limit: '작업실은 한 사람이 5개까지 만들 수 있어요.',
  room_join_limit: '작업실은 20개까지 참여할 수 있어요.',
  room_full: '이 작업실은 정원(30명)이 다 찼어요.',
  room_owner_cannot_leave: '작업실 주인은 나갈 수 없어요. 작업실을 지우거나 그대로 두세요.',
  room_post_not_found: '글을 찾을 수 없거나 볼 수 없는 글이에요.',
  room_post_too_big: '글이 너무 길어요 (한 글 최대 약 500KB).',
  room_post_limit: '이 작업실의 글이 1000개를 넘었어요.',
  room_space: '이 작업실의 글 저장 공간(30MB)이 가득 찼어요.',
  room_no_edit: '이 글을 고칠 권한이 없어요.',
  room_folder_locked: '폴더를 만든 사람만 고칠 수 있게 잠긴 폴더예요.',
  room_conflict: '다른 참여자가 먼저 고쳤어요.',
  room_need_password: '비밀번호를 넣어 주세요.',
  room_bad_password: '비밀번호는 4~64자로 정해 주세요.',
  room_bad_value: '설정 값이 올바르지 않아요.',
  room_bad_nick: '닉네임을 적어 주세요.',
  room_deadline_limit: '마감은 300개까지 등록할 수 있어요.',
  room_todo_limit: '하루 투두는 50개까지 쓸 수 있어요.',
  room_routine_limit: '반복 일정(루틴)은 30개까지 만들 수 있어요.',
  room_plan_limit: '진행 계획은 50개까지 적을 수 있어요.',
  room_deadline_not_found: '마감을 찾을 수 없어요. 다른 참여자가 지웠을 수 있어요.',
  room_chat_slow: '채팅을 너무 빨리 보내고 있어요. 잠깐 쉬었다가 보내 주세요.',
  room_chat_empty: '보낼 내용을 적어 주세요.',
  room_folder_too_big: '작업실 자료가 너무 커요.',
  room_folder_not_found: '폴더를 찾을 수 없어요.',
  room_chat_no_peer: '이 참여자에게는 메시지를 보낼 수 없어요.',
  room_todo_reorder: '순서 바꾸기가 아직 준비되지 않았어요. 사이트 관리자가 서버 설정(SQL)을 마치면 쓸 수 있어요.',
  room_routine_edit: '루틴 고치기가 아직 준비되지 않았어요. 사이트 관리자가 서버 설정(SQL)을 마치면 쓸 수 있어요.',
  room_bad_input: '내용을 적어 주세요.',
};
const errMsg = (e) => { const m = e?.message || String(e || ''); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayDiff = (s) => Math.round((new Date(`${s}T12:00:00`) - new Date(`${today()}T12:00:00`)) / 86400000);
const dLabel = (n) => (n === 0 ? 'D-DAY' : n > 0 ? `D-${n}` : `D+${-n}`);
const shortDay = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const dayText = (s) => { const d = new Date(`${s}T12:00:00`); return d.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }); };
const clock = (iso) => new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const VIS = { public: ['globe', '공개', '참여자 모두 볼 수 있어요'], private: ['eye-off', '비공개', '나와 폴더 관리자만 볼 수 있어요'], password: ['lock', '비밀번호', '비밀번호를 아는 참여자만 볼 수 있어요'] };
const visChip = (v) => `<span class="chip rv-${v}">${icon(VIS[v][0], 12)} ${VIS[v][1]}</span>`;
const editChip = (m) => (m === 'members' ? `<span class="chip">${icon('users', 12)} 함께 편집</span>` : '');
// 글 종류: 캐릭터 폴더처럼 캐릭터·세계관·연성·플롯·썰·메모로 나눠 봄
const KINDS = ['post', 'character', 'world', 'story', 'plot', 'ssul', 'memo'];
const kindInfo = (k) => (k && k !== 'post' && TYPES[k] ? { icon: TYPES[k].icon, label: TYPES[k].label } : { icon: 'file-text', label: '글' });
const kindChip = (k, imported) => `${k && k !== 'post' ? `<span class="chip">${icon(kindInfo(k).icon, 12)} ${esc(kindInfo(k).label)}</span>` : ''}${imported ? `<span class="chip" title="개인 작업실에서 복사해 온 글">${icon('download', 12)} 불러옴</span>` : ''}`;
const swatch = (c) => (c ? `style="--rc:${esc(c)}"` : '');
const textLen = (html) => { const d = document.createElement('div'); d.innerHTML = html; return (d.textContent || '').replace(/\s/g, '').length; };

function needCloud(root) {
  root.innerHTML = `${pageHead('users', '공동작업실', '여럿이 함께 쓰는 작업실이에요.')}${emptyState('cloud-off', '체험 모드에서는 쓸 수 없어요', '회원가입 후 로그인하면 공동작업실을 만들거나 참여할 수 있어요.')}`;
}

// 메뉴의 안 읽은 채팅 수
export async function refreshRoomBadge() {
  if (!cloud()) return;
  try {
    const rooms = await rpc('my_rooms');
    if (Array.isArray(rooms)) dropMissingRooms(rooms);
    const n = (rooms || []).reduce((a, r) => a + (+r.unread || 0), 0);
    document.querySelectorAll('[data-room-badge]').forEach((b) => { b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; });
  } catch { /* 조용히 */ }
}

// ---------------- 채팅 알림 ----------------
// O-note가 열려 있는 동안(다른 화면·다른 탭에 있어도) 15초마다 새 메시지를 확인해서 알려줌
// 알림을 끈 채팅방, 이미 읽은 메시지, 지금 보고 있는 채팅은 알리지 않음
const CHAT_KEY = () => `onote-chat-last:${store.user?.id || ''}`;
let chatTimer = null;
const viewingChat = (it) => {
  if (document.visibilityState !== 'visible') return false;
  const h = location.hash;
  if (!h.startsWith(`#/room/${it.room}?`) || !/[?&]tab=chat\b/.test(h)) return false;
  const w = (h.match(/[?&]with=([^&]+)/) || [])[1] || null;
  return it.dm ? w === it.user : !w;
};
async function chatTick() {
  if (!cloud() || !store.user) return;
  const run = async () => {
    const key = CHAT_KEY();
    const after = +(localStorage.getItem(key) || 0) || null;
    let r;
    try { r = await rpc('room_chat_new', { p_after: after }); } catch { return; }
    if (r?.max != null && (!after || r.max >= after)) localStorage.setItem(key, String(r.max));
    if (!after) return; // 처음엔 위치만 기억
    const items = (r?.items || []).filter((it) => !viewingChat(it));
    if (!items.length) return;
    refreshRoomBadge();
    // 같은 채팅방 메시지는 하나로 묶어서
    const groups = new Map();
    items.forEach((it) => { const k = `${it.room}:${it.dm ? it.user : 'all'}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); });
    const quiet = document.visibilityState === 'visible' && document.hasFocus();
    let shown = 0;
    for (const [k, list] of groups) {
      const last = list[list.length - 1];
      const title = `${last.room_name} · ${last.dm ? `${last.nick} (1:1)` : '전체 채팅'}`;
      const text = list.length > 1 ? `${last.nick}: ${last.body} 외 ${list.length - 1}개` : `${last.nick}: ${last.body}`;
      const hash = `#/room/${last.room}?tab=chat${last.dm ? `&with=${last.user}` : ''}`;
      if (shown++ >= 3) break;
      // 화면을 보고 있으면 화면 안 알림, 아니면 기기 알림 (알림을 켠 경우)
      if (quiet || !(await Notify.showNow(`💬 ${title}`, text, `onote-chat:${k}`, hash))) toast(`💬 ${title} · ${text}`, 'info');
    }
  };
  // 여러 탭이 열려 있어도 한 번만 알리도록
  if (navigator.locks?.request) await navigator.locks.request('onote-chat', run); else await run();
}
export function startChatWatch() {
  if (!cloud() || chatTimer) return;
  chatTick();
  chatTimer = setInterval(chatTick, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') chatTick(); });
}

// ---------------- 작업실 목록 ----------------
export function renderRooms(root) {
  if (!cloud()) return needCloud(root);
  root.innerHTML = `${pageHead('users', '공동작업실', '여럿이 함께 글을 쓰고, 마감·투두를 나누고, 채팅해요. 개인 작업실과는 따로 저장돼요.',
    `<button class="btn ghost" id="rm-join">${icon('door-open', 18)} 참여 코드</button><button class="btn primary" id="rm-new">${icon('plus', 18)} 새 작업실</button>`)}
    <div id="rm-list"><p class="muted">불러오는 중…</p></div>`;
  const load = async () => {
    const box = root.querySelector('#rm-list'); if (!box) return;
    try {
      const rooms = await rpc('my_rooms');
      if (Array.isArray(rooms)) dropMissingRooms(rooms);
      box.innerHTML = rooms.length ? `<div class="room-grid">${rooms.map((r) => `
        <a class="room-card card" href="#/room/${esc(r.id)}" ${swatch(r.color)}>
          <span class="rc-bar"></span>
          <span class="rc-name">${esc(r.name)}${r.role === 'owner' ? ` <span class="chip">${icon('crown', 11)} 주인</span>` : ''}</span>
          ${r.descr ? `<span class="rc-desc">${esc(r.descr)}</span>` : ''}
          <span class="rc-meta">${icon('users', 13)} ${r.members}명${+r.soon ? ` · ${icon('calendar-clock', 13)} 일주일 안 마감 ${r.soon}` : ''}${+r.unread ? `<span class="nbadge">${r.unread > 99 ? '99+' : r.unread}</span>` : ''}</span>
        </a>`).join('')}</div>`
        : emptyState('users', '아직 참여한 작업실이 없어요', '새 작업실을 만들고 참여 코드를 친구에게 알려 주거나, 받은 참여 코드로 들어가 보세요.',
          `<button class="btn primary" id="rm-new2">${icon('plus', 18)} 새 작업실 만들기</button>`);
      box.querySelector('#rm-new2')?.addEventListener('click', create);
    } catch (e) { box.innerHTML = emptyState('cloud-off', '작업실을 불러오지 못했어요', errMsg(e)); }
  };
  const create = async () => {
    const v = await roomDialog();
    if (!v) return;
    try { const id = await rpc('room_create', { p_name: v.name, p_descr: v.descr, p_color: v.color, p_nick: v.nick }); toast('작업실을 만들었어요', 'ok'); location.hash = `#/room/${id}?tab=members`; } catch (e) { toast(errMsg(e), 'error'); }
  };
  root.querySelector('#rm-new').onclick = create;
  root.querySelector('#rm-join').onclick = async () => {
    const v = await modal({
      title: '참여 코드로 들어가기',
      body: `<div class="form"><label class="lbl" for="rj-code">참여 코드 (8자리)</label><input class="input" id="rj-code" maxlength="8" autocomplete="off" placeholder="예: Ab3dE9xY">
        <label class="lbl" for="rj-nick">이 작업실에서 쓸 닉네임</label><input class="input" id="rj-nick" maxlength="20" value="${esc(store.profile?.display_name || '')}">
        <p class="muted small">참여자에게는 닉네임만 보이고, 로그인 아이디·이메일은 보이지 않아요.</p></div>`,
      actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '들어가기', cls: 'primary', icon: 'door-open', value: (w) => ({ code: w.querySelector('#rj-code').value.trim(), nick: w.querySelector('#rj-nick').value.trim() }) }],
    });
    if (!v?.code) return;
    try { const id = await rpc('room_join', { p_code: v.code, p_nick: v.nick }); toast('작업실에 들어왔어요', 'ok'); location.hash = `#/room/${id}`; } catch (e) { toast(errMsg(e), 'error'); }
  };
  load();
}

function roomDialog(r = null) {
  return modal({
    title: r ? '작업실 정보 고치기' : '새 공동작업실',
    body: `<div class="form">
      <label class="lbl" for="rd-name">작업실 이름</label><input class="input" id="rd-name" maxlength="40" value="${esc(r?.name || '')}" placeholder="예: 겨울 합작 작업실">
      <label class="lbl" for="rd-desc">소개 (선택)</label><textarea class="input" id="rd-desc" maxlength="300" rows="2">${esc(r?.descr || '')}</textarea>
      <span class="lbl">색</span>${colorPick('rd-color', r?.color || COLORS[0], COLORS)}
      ${r ? `<label class="check"><input type="checkbox" id="rd-open" ${r.join_open ? 'checked' : ''}><span>참여 코드로 새 참여자 받기</span></label>`
    : `<label class="lbl" for="rd-nick">이 작업실에서 쓸 내 닉네임</label><input class="input" id="rd-nick" maxlength="20" value="${esc(store.profile?.display_name || '')}">
         <p class="muted small">참여자에게는 닉네임만 보이고, 로그인 아이디·이메일은 보이지 않아요.</p>`}
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: r ? '저장' : '만들기', cls: 'primary', icon: 'check', value: (w) => {
        const name = w.querySelector('#rd-name').value.trim();
        if (!name) { toast('작업실 이름을 적어 주세요', 'error'); return false; }
        return { name, descr: w.querySelector('#rd-desc').value.trim(), color: normHex(pickedColor(w, 'rd-color')) || '', nick: w.querySelector('#rd-nick')?.value.trim(), open: w.querySelector('#rd-open')?.checked };
      },
    }],
    onOpen: (w) => bindColorPick(w, 'rd-color'),
  });
}

// ---------------- 작업실 화면 ----------------
const TABS = [['folders', 'folder-heart', '캐릭터 폴더'], ['wishes', 'gift', '커미션'], ['photos', 'images', '사진'], ['deadline', 'calendar-clock', '마감 트래커'], ['todo', 'list-checks', '매일 투두'], ['chat', 'message-circle', '채팅'], ['members', 'users', '참여자']];

export function renderRoom(root, parts, q) {
  if (!cloud()) { needCloud(root); return null; }
  const id = parts[1];
  if (parts[2] === 'f' && parts[3] && parts[4] === 'ssul-archive') return renderRoomSsulArchive(root, id, parts[3], q);
  if (parts[2] === 'f' && parts[3]) return renderRoomFolderPage(root, id, parts[3], q);
  if (parts[2] === 'd' && parts[3]) { openDoc(root, id, parts[3], parts[4] || 'view'); return null; }
  if (parts[2] === 'p' && parts[4] === 'edit') return renderPostEdit(root, id, parts[3]);
  if (parts[2] === 'p') { renderPostView(root, id, parts[3]); return null; }
  const tab = TABS.some(([k]) => k === q.get('tab')) ? q.get('tab') : 'folders';
  const ctx = { alive: true, timers: [] };
  let shown = null; // 지금 화면에 그린 작업실 정보 (JSON)
  const draw = (room) => {
    shown = JSON.stringify(room);
    rememberRoom(room);
    root.innerHTML = `
      <header class="room-hero card" ${swatch(room.color)}>
        <a class="btn ghost sm" href="#/rooms">${icon('arrow-left', 16)}<span>작업실 목록</span></a>
        <h1>${esc(room.name)}</h1>
        ${room.descr ? `<p class="muted">${esc(room.descr)}</p>` : ''}
        <p class="small muted">${icon('users', 13)} ${room.members.length}명 · 나는 <b>${esc(room.nick)}</b>${room.role === 'owner' ? ` <span class="chip">${icon('crown', 11)} 주인</span>` : ''}</p>
      </header>
      <div class="tabs">${TABS.map(([k, ic, n]) => `<a class="tab ${tab === k ? 'on' : ''}" href="#/room/${esc(id)}?tab=${k}">${icon(ic, 16)} ${n}</a>`).join('')}</div>
      <div id="room-body"></div>`;
    const body = root.querySelector('#room-body');
    const redraw = () => renderRoom(root, parts, q);
    if (tab === 'folders') renderRoomFolders(body, room, ctx);
    if (tab === 'wishes') renderRoomWishes(body, room, ctx);
    if (tab === 'photos') renderRoomPhotos(body, room, ctx);
    if (tab === 'deadline') tabDeadline(body, room, ctx);
    if (tab === 'todo') tabTodo(body, room, ctx, q);
    if (tab === 'chat') tabChat(body, room, ctx, q);
    if (tab === 'members') tabMembers(body, room, redraw);
  };
  // 이 작업실을 방금 봤다면 머리말과 탭을 바로 그리고, 작업실 정보는 뒤에서 새로 받아 바뀐 경우에만 다시 그림
  const known = recalledRoom(id);
  // 작업실 정보와 함께 모든 탭 자료를 미리 받아 둬서 탭을 옮길 때 바로 보이게
  prefetchRoom(id, today());
  if (known) draw(known); else root.innerHTML = '<p class="muted">불러오는 중…</p>';
  (async () => {
    let room;
    try { room = await rpc('room_get', { p_room: id }, { fresh: !!known }); } catch (e) {
      if (!ctx.alive) return;
      const m = e?.message || '';
      // 이미 그린 화면은 연결 문제일 땐 그대로 두고, 작업실에서 나가졌을 때만 안내
      if (known && !/room_not_member|room_not_found/.test(m)) return;
      forgetRoom(id);
      root.innerHTML = emptyState('door-closed', '작업실을 열 수 없어요', errMsg(e), `<a class="btn primary" href="#/rooms">작업실 목록</a>`);
      return;
    }
    if (!ctx.alive) return;
    if (JSON.stringify(room) !== shown) {
      if (known) { ctx.timers.forEach(clearInterval); ctx.timers.length = 0; try { ctx.flush?.(); } catch { /* noop */ } }
      draw(room);
    } else rememberRoom(room);
  })();
  return { cleanup: () => { ctx.alive = false; ctx.timers.forEach(clearInterval); try { ctx.flush?.(); } catch { /* noop */ } } };
}

// ----- 폴더 안 글 (보기·편집) -----
// 글 목록은 폴더 화면(room-folder.js)에서. 글은 모두 작업실 캐릭터 폴더 안에 있음
const backHref = (roomId, p) => (p?.folder_id ? `#/room/${roomId}/f/${p.folder_id}?tab=${p.kind}` : `#/room/${roomId}`);

// 비밀번호 글: 비밀번호를 물어보고 다시 불러옴
async function getPost(postId, ask = true) {
  let pw = pwMemo.get(postId) || null;
  for (;;) {
    const p = await rpc('room_post_get', { p_post: postId, p_pw: pw });
    if (!p.locked) { if (pw) pwMemo.set(postId, pw); return p; }
    if (!ask) return p;
    if (p.locked === 'wait') { toast('비밀번호를 여러 번 틀렸어요. 10분 뒤에 다시 시도해 주세요.', 'error'); return p; }
    if (p.locked === 'wrong') toast('비밀번호가 맞지 않아요', 'error');
    pw = await modal({
      title: '비밀번호가 걸린 글',
      body: `<div class="form"><p><b>${esc(p.title || '제목 없는 글')}</b> <span class="muted small">· ${esc(p.author)}</span></p><label class="lbl" for="pp-pw">비밀번호</label><input class="input" id="pp-pw" type="password" autocomplete="off"></div>`,
      actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '열기', cls: 'primary', icon: 'lock-open', value: (w) => w.querySelector('#pp-pw').value || false }],
      onOpen: (w, close) => w.querySelector('#pp-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.value) { e.preventDefault(); close(e.target.value); } }),
    });
    if (!pw) return p;
  }
}

// 캐릭터·세계관·연성: 개인 작업실과 같은 에디터로 열기
async function openDoc(root, roomId, postId, mode) {
  root.innerHTML = '<p class="muted">불러오는 중…</p>';
  let p;
  try { p = await getPost(postId); } catch (e) { root.innerHTML = emptyState('file-x', '문서를 열 수 없어요', errMsg(e), `<a class="btn" href="#/room/${esc(roomId)}">작업실로</a>`); return; }
  if (p.locked) { root.innerHTML = emptyState('lock', '비밀번호가 걸린 문서예요', '비밀번호를 아는 참여자만 볼 수 있어요.', `<button class="btn primary" id="pv-retry">${icon('lock-open', 16)} 비밀번호 넣기</button> <a class="btn ghost" href="${esc(backHref(roomId, p))}">폴더로</a>`); root.querySelector('#pv-retry').onclick = () => openDoc(root, roomId, postId, mode); return; }
  if (!EDITOR_KINDS.includes(p.kind)) { location.replace(`#/room/${roomId}/p/${postId}`); return; }
  await mountRoomDoc(p, roomId, mode, pwMemo.get(postId) || null);
}

async function renderPostView(root, roomId, postId) {
  root.innerHTML = '<p class="muted">불러오는 중…</p>';
  let p;
  try { p = await getPost(postId); } catch (e) { root.innerHTML = emptyState('file-x', '글을 열 수 없어요', errMsg(e), `<a class="btn" href="#/room/${esc(roomId)}">작업실로</a>`); return; }
  if (p.locked) { root.innerHTML = emptyState('lock', '비밀번호가 걸린 글이에요', '비밀번호를 아는 참여자만 볼 수 있어요.', `<button class="btn primary" id="pv-retry">${icon('lock-open', 16)} 비밀번호 넣기</button> <a class="btn ghost" href="${esc(backHref(roomId, p))}">폴더로</a>`); root.querySelector('#pv-retry').onclick = () => renderPostView(root, roomId, postId); return; }
  if (EDITOR_KINDS.includes(p.kind)) { mountRoomDoc(p, roomId, 'view', pwMemo.get(p.id) || null); return; }
  root.innerHTML = `
    <div class="edit-head">
      <a class="btn ghost sm" href="${esc(backHref(roomId, p))}">${icon('arrow-left', 16)}<span>${p.folder_id ? '폴더' : '작업실'}</span></a>
      <span class="grow"></span>
      ${p.mine ? `<button class="btn ghost sm danger" id="pv-del">${icon('trash', 15)}<span class="hide-m">삭제</span></button>` : ''}
      ${p.can_edit ? `<a class="btn primary sm" href="#/room/${esc(roomId)}/p/${esc(p.id)}/edit">${icon('pencil', 16)}<span>편집</span></a>` : ''}
    </div>
    <article class="room-doc card">
      <h1>${esc(p.title || '제목 없는 글')}</h1>
      <p class="rp-meta">${kindChip(p.kind, p.imported)}${visChip(p.visibility)}${editChip(p.edit_mode)}<span class="muted small">${esc(p.author)}${p.mine ? ' (나)' : ''} · ${timeAgo(p.updated_at)} ${esc(p.updated_by)} 수정</span></p>
      <div class="room-text">${cleanRichHtml(p.html) || '<p class="muted">아직 내용이 없어요.</p>'}</div>
    </article>
    <div id="pv-heart"></div>
    <div id="pv-comments"></div>`;
  mountPostHeart(root.querySelector('#pv-heart'), { room: roomId, post: p.id, mine: p.mine, pw: pwMemo.get(p.id) || null });
  mountRoomComments(root.querySelector('#pv-comments'), { post: p.id, pw: pwMemo.get(p.id) || null });
  root.querySelector('#pv-del')?.addEventListener('click', () => deletePost(roomId, p));
}

async function deletePost(roomId, p) {
  if (!(await confirmBox(`'${p.title || '제목 없는 글'}' 글을 지울까요? 참여자 모두에게서 사라지고 되돌릴 수 없어요.`, '삭제', true))) return;
  try { await rpc('room_post_delete', { p_post: p.id }); dropPostLinks(p.id); toast('지웠어요', 'ok'); location.hash = backHref(roomId, p); } catch (e) { toast(errMsg(e), 'error'); }
}

// ----- 글 편집 (자동 저장 + 동시 편집 충돌 확인) -----
function renderPostEdit(view, roomId, postId) {
  const root = document.createElement('div');
  view.replaceChildren(root);
  root.innerHTML = '<p class="muted">불러오는 중…</p>';
  const st = { alive: true, p: null, dirty: false, saving: false, conflict: false };
  const save = async ({ force = false, quiet = true } = {}) => {
    if (!st.p || st.saving || (!st.dirty && !force) || (st.conflict && !force)) return;
    st.saving = true; setState('저장 중…');
    const area = root.querySelector('.rp-area');
    const html = cleanRichHtml(area.innerHTML);
    const title = root.querySelector('#rp-title').value;
    st.dirty = false;
    try {
      const r = await rpc('room_post_save', { p_room: roomId, p_post: st.p.id, p_title: title, p_html: html, p_chars: textLen(html), p_version: st.p.version, p_pw: pwMemo.get(st.p.id) || null, p_force: force });
      if (r.error) throw new Error('room_no_edit');
      st.p.version = r.version; st.conflict = false;
      setState(`저장됨 · ${clock(new Date().toISOString())}`);
      if (!quiet) toast('저장했어요', 'ok');
    } catch (e) {
      st.dirty = true;
      if (String(e.message).includes('room_conflict')) { st.conflict = true; setState('다른 참여자가 고쳤어요'); onConflict(); } else { setState('저장 못 함'); toast(errMsg(e), 'error'); }
    } finally { st.saving = false; }
  };
  const later = debounce(() => save(), 2500);
  const setState = (t) => { const s = root.querySelector('#rp-state'); if (s) s.textContent = t; };
  const onConflict = async () => {
    const v = await modal({
      title: '다른 참여자가 먼저 고쳤어요',
      body: '<p>이 글을 편집하는 동안 다른 참여자가 저장했어요.</p><ul class="share-notes"><li><b>최신 내용 불러오기</b>: 상대가 고친 내용을 불러와요. 내가 방금 쓴 내용은 복사해 두었다가 다시 붙여넣어 주세요.</li><li><b>내 내용으로 덮어쓰기</b>: 상대가 고친 내용이 사라져요.</li></ul>',
      actions: [{ label: '내 내용 복사', cls: 'ghost', icon: 'copy', value: async () => { try { await navigator.clipboard.writeText(root.querySelector('.rp-area').innerText); toast('복사했어요', 'ok'); } catch { toast('복사하지 못했어요', 'error'); } return false; } },
        { label: '덮어쓰기', cls: 'ghost danger', value: () => 'force' }, { label: '최신 내용 불러오기', cls: 'primary', icon: 'refresh-cw', value: () => 'reload' }],
    });
    if (!st.alive) return;
    if (v === 'force') save({ force: true, quiet: false });
    else if (v === 'reload') { st.dirty = false; st.conflict = false; load(); }
  };
  const load = async () => {
    let p;
    try { p = await getPost(postId); } catch (e) { root.innerHTML = emptyState('file-x', '글을 열 수 없어요', errMsg(e), `<a class="btn" href="#/room/${esc(roomId)}">작업실로</a>`); return; }
    if (!st.alive) return;
    if (p.locked || !p.can_edit) { location.replace(`#/room/${roomId}/p/${postId}`); return; }
    if (EDITOR_KINDS.includes(p.kind)) { mountRoomDoc(p, roomId, 'edit', pwMemo.get(p.id) || null); return; }
    st.p = p;
    root.innerHTML = `
      <div class="edit-head">
        <a class="btn ghost sm" href="#/room/${esc(roomId)}/p/${esc(p.id)}">${icon('eye', 16)}<span>보기</span></a>
        <span class="type-tag">${icon(kindInfo(p.kind).icon, 14)} 공동작업실 ${esc(kindInfo(p.kind).label)}</span>
        <span class="grow"></span>
        <span class="muted small" id="rp-state">${p.edit_mode === 'members' ? '함께 편집 · 자동 저장' : '자동 저장'}</span>
        ${p.mine ? `<button class="btn ghost sm" id="rp-set">${icon('settings-2', 15)}<span class="hide-m">종류·공개·편집 설정</span></button><button class="btn ghost sm danger" id="rp-del">${icon('trash', 15)}</button>` : ''}
        <button class="btn primary sm" id="rp-save">${icon('check', 15)}<span>저장</span></button>
      </div>
      <div class="ssul-form card">
        <input class="input title-in" id="rp-title" value="${esc(p.title || '')}" placeholder="글 제목" maxlength="200">
        <p class="rp-meta">${kindChip(p.kind, p.imported)}${visChip(p.visibility)}${editChip(p.edit_mode)}<span class="muted small">${p.mine ? '내 글' : `${esc(p.author)}의 글 · 함께 편집 중`} · 마지막 수정 ${esc(p.updated_by)} ${timeAgo(p.updated_at)}</span></p>
        <div class="rich">${richToolsHTML({ html: true })}<div class="input rich-area rp-area" contenteditable="true" role="textbox" aria-multiline="true" aria-label="글 내용" data-ph="내용을 적어요. 글자를 골라 위 버튼으로 꾸밀 수 있어요.">${cleanRichHtml(p.html)}</div></div>
      </div>`;
    bindRich(root, { room: roomId });
    root.querySelector('#rp-set')?.addEventListener('click', async () => { await save(); const ok = await postSettings(st.p); if (ok) load(); });
    root.querySelector('#rp-del')?.addEventListener('click', () => deletePost(roomId, st.p));
    root.querySelector('#rp-save').onclick = () => { st.dirty = true; save({ quiet: false }); };
    if (!p.title) root.querySelector('#rp-title').focus();
  };
  root.addEventListener('input', (e) => { if (e.target.closest('#rp-title, .rp-area')) { st.dirty = true; setState('고치는 중…'); later(); } });
  load();
  return { cleanup: () => { st.alive = false; if (st.dirty && !st.conflict) save(); } };
}

export async function postSettings(p) {
  const v = await modal({
    title: '글 종류 · 공개 범위 · 편집 권한',
    body: `<div class="form">
      <label class="lbl" for="ps-kind">글 종류 (폴더 안 탭)</label>
      <select class="input" id="ps-kind">${(p.kind === 'character' || p.kind === 'world' ? ['character', 'world'] : p.kind === 'story' ? ['story'] : KINDS.filter((k) => !EDITOR_KINDS.includes(k) && (k !== 'post' || p.kind === 'post'))).map((k) => `<option value="${k}" ${(p.kind || 'post') === k ? 'selected' : ''}>${esc(kindInfo(k).label)}</option>`).join('')}</select>
      <span class="lbl">누가 볼 수 있나요?</span>
      ${Object.entries(VIS).map(([k, [ic, n, d]]) => `<label class="radio-card"><input type="radio" name="ps-vis" value="${k}" ${p.visibility === k ? 'checked' : ''}><span>${icon(ic, 16)} <b>${n}</b><small>${d}</small></span></label>`).join('')}
      <div id="ps-pw-row" ${p.visibility === 'password' ? '' : 'hidden'}><label class="lbl" for="ps-pw">비밀번호 ${p.has_pw ? '(바꿀 때만 적기)' : ''}</label><input class="input" id="ps-pw" type="password" maxlength="64" autocomplete="new-password" placeholder="4자 이상"></div>
      <span class="lbl">누가 고칠 수 있나요?</span>
      <label class="radio-card"><input type="radio" name="ps-edit" value="author" ${p.edit_mode !== 'members' ? 'checked' : ''}><span>${icon('user', 16)} <b>나만</b><small>다른 참여자는 읽기만 해요</small></span></label>
      <label class="radio-card"><input type="radio" name="ps-edit" value="members" ${p.edit_mode === 'members' ? 'checked' : ''}><span>${icon('users', 16)} <b>참여자 모두</b><small>볼 수 있는 참여자 누구나 함께 고쳐요 (비공개 글은 나와 폴더 관리자만)</small></span></label>
      <p class="muted small">비밀번호는 서버에 암호화해서 저장해요. 작업실 주인도 비밀번호 없이는 내용을 볼 수 없어요.</p>
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '저장', cls: 'primary', icon: 'check', value: (w) => {
        const vis = w.querySelector('[name="ps-vis"]:checked').value;
        const pw = w.querySelector('#ps-pw').value;
        if (vis === 'password' && !pw && !p.has_pw) { toast('비밀번호를 정해 주세요', 'error'); return false; }
        if (pw && (pw.length < 4 || pw.length > 64)) { toast('비밀번호는 4~64자로 정해 주세요', 'error'); return false; }
        return { vis, pw, edit: w.querySelector('[name="ps-edit"]:checked').value, kind: w.querySelector('#ps-kind').value };
      },
    }],
    onOpen: (w) => w.querySelectorAll('[name="ps-vis"]').forEach((r) => r.addEventListener('change', () => { w.querySelector('#ps-pw-row').hidden = w.querySelector('[name="ps-vis"]:checked').value !== 'password'; })),
  });
  if (!v) return false;
  try {
    await rpc('room_post_settings', { p_post: p.id, p_visibility: v.vis, p_edit_mode: v.edit, p_password: v.pw || null });
    if (v.kind !== (p.kind || 'post')) await rpc('room_post_kind', { p_post: p.id, p_kind: v.kind });
    toast('설정을 바꿨어요', 'ok');
    return true;
  } catch (e) { toast(errMsg(e), 'error'); return false; }
}

// ----- 마감 트래커 -----
const PLAN_ST = { todo: ['circle', '시작 전'], doing: ['loader', '진행 중'], done: ['circle-check', '완료'] };
async function tabDeadline(body, room, ctx) {
  const opened = new Set(); // 참여자별 진행을 펼쳐 둔 마감
  let focusAdd = null; // 다시 그린 뒤 입력칸에 포커스를 돌려줄 마감
  // 참여자별 진행 계획 (각자 자기 것만 고침)
  const planHtml = (d) => {
    const mineP = d.plans.find((p) => p.mine);
    const noPlan = room.members.filter((m) => !d.plans.some((p) => p.user === m.id));
    const card = (p) => {
      const items = p.items || [];
      const nDone = items.filter((x) => x.done).length;
      const pct = items.length ? Math.round((nDone / items.length) * 100) : p.status === 'done' ? 100 : 0;
      const [sic, slabel] = PLAN_ST[p.status] || PLAN_ST.todo;
      return `<section class="pl-card ${p.mine ? 'mine' : ''}" data-plan-of="${esc(d.id)}">
        <header><b>${esc(p.nick)}${p.mine ? ' (나)' : ''}</b>
          ${p.mine ? `<select class="input pl-st" data-pl-st aria-label="내 진행 상태">${Object.entries(PLAN_ST).map(([k, [, l]]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`
    : `<span class="chip pl-chip ${esc(p.status)}">${icon(sic, 12)} ${slabel}</span>`}
          <span class="grow"></span><span class="muted small">${items.length ? `${nDone}/${items.length}` : ''}</span></header>
        <div class="pl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></div>
        ${items.length ? `<ul class="pl-items">${items.map((x) => {
    const n = x.d ? dayDiff(x.d) : null;
    return `<li class="${x.done ? 'done' : ''}" data-pi="${esc(x.id)}">
            ${p.mine && items.length > 1 ? dragHandle(icon('grip-vertical', 14)) : ''}
            <label class="dl-check"><input type="checkbox" ${p.mine ? 'data-pi-tick' : 'disabled'} ${x.done ? 'checked' : ''} aria-label="완료"><span></span></label>
            <span class="pl-t">${esc(x.t)}</span>
            ${x.d ? `<span class="pl-d ${!x.done && n < 0 ? 'over' : !x.done && n <= 2 ? 'soon' : ''}" title="${dayText(x.d)}">${shortDay(x.d)}</span>` : ''}
            ${p.mine ? `<button type="button" class="icon-btn sm pl-ed" data-pi-edit aria-label="고치기" title="고치기">${icon('pencil', 13)}</button><button type="button" class="icon-btn sm danger" data-pi-del aria-label="지우기">${icon('x', 13)}</button>` : ''}
          </li>`;
  }).join('')}</ul>` : `<p class="muted small">${p.mine ? '아래에 할 일과 날짜를 적어 계획을 세워 보세요.' : '아직 세부 계획이 없어요.'}</p>`}
        ${p.mine ? `<form class="pl-add" data-pl-add="${esc(d.id)}"><input class="input" name="t" maxlength="200" placeholder="할 일 (예: 콘티 완성)" autocomplete="off"><input class="input" type="date" name="d" value="" max="${esc(d.due)}" aria-label="날짜 (선택)"><button class="btn primary sm" aria-label="추가">${icon('plus', 15)}</button></form>
          <button type="button" class="btn ghost sm danger pl-clear" data-pl-clear>${icon('trash', 13)} 내 계획 지우기</button>` : ''}
      </section>`;
    };
    return `<div class="dl-plans">
      ${d.plans.map(card).join('')}
      ${mineP ? '' : `<button type="button" class="btn ghost pl-new" data-pl-new>${icon('plus', 15)} 내 진행 계획 만들기</button>`}
      ${noPlan.filter((m) => !m.me).length ? `<p class="muted small">${icon('info', 12)} 아직 계획 없음: ${noPlan.filter((m) => !m.me).map((m) => esc(m.nick)).join(', ')}</p>` : ''}
    </div>`;
  };
  let shownList = []; // 마지막으로 그린 마감 목록 (끌어서 옮기기에서 씀)
  // 내 계획 항목 끌어서 순서 바꾸기
  attachListDrag(body, {
    item: '.pl-items > li',
    idOf: (li) => li.dataset.pi,
    onDrop: (ids, ul) => {
      const d = shownList.find((x) => x.id === ul.closest('[data-plan-of]')?.dataset.planOf);
      const mine = d?.plans.find((p) => p.mine); if (!mine) return null;
      const pos = new Map(ids.map((id, i) => [id, i]));
      const items = [...(mine.items || [])].sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
      return savePlanOf(d, { items });
    },
  });
  let savePlanOf = async () => {};
  const load = async () => {
    let list;
    try { list = await rpc('room_deadlines', { p_room: room.id }); } catch (e) { body.innerHTML = emptyState('cloud-off', '마감을 불러오지 못했어요', errMsg(e)); return; }
    if (!ctx.alive) return;
    list.forEach((d) => { d.plans = d.plans || []; });
    shownList = list;
    const open = list.filter((d) => !d.done);
    const done = list.filter((d) => d.done);
    // 버튼에 보일 요약: 완료한 사람 / 계획 세운 사람
    const planSummary = (d) => {
      if (!d.plans.length) return '진행';
      const fin = d.plans.filter((p) => p.status === 'done').length;
      return `진행 ${fin}/${d.plans.length}`;
    };
    const row = (d) => {
      const n = dayDiff(d.due);
      const cls = d.done ? 'done' : n < 0 ? 'over' : n <= 3 ? 'soon' : '';
      return `<div class="dl-row ${cls}" data-id="${esc(d.id)}">
        <label class="dl-check"><input type="checkbox" data-done ${d.done ? 'checked' : ''} aria-label="완료"><span></span></label>
        <span class="dl-d">${d.done ? '완료' : dLabel(n)}</span>
        <span class="dl-main"><b>${esc(d.title)}</b><small class="muted">${dayText(d.due)} · ${esc(d.by)}${d.note ? ` · ${esc(d.note)}` : ''}</small></span>
        <button type="button" class="btn ghost sm dl-pbtn ${opened.has(d.id) ? 'on' : ''}" data-plans aria-expanded="${opened.has(d.id)}" title="참여자별 진행 상황">${icon('users', 14)} ${planSummary(d)}</button>
        <button type="button" class="icon-btn sm" data-edit title="고치기" aria-label="고치기">${icon('pencil', 15)}</button>
        ${d.mine || room.role === 'owner' ? `<button type="button" class="icon-btn sm danger" data-del title="지우기" aria-label="지우기">${icon('trash', 15)}</button>` : ''}
      </div>${opened.has(d.id) ? planHtml(d) : ''}`;
    };
    body.innerHTML = `
      <form class="dl-add card" id="dl-add">
        <input class="input" name="title" maxlength="120" placeholder="마감 이름 (예: 합작 원고 1차)" required>
        <input class="input" type="date" name="due" value="${addDays(today(), 7)}" required>
        <input class="input" name="note" maxlength="300" placeholder="메모 (선택)">
        <button class="btn primary">${icon('plus', 16)} 추가</button>
      </form>
      <p class="muted small">${icon('info', 13)} 참여자 모두가 함께 추가하고 완료 표시를 할 수 있어요. <b>진행</b>을 누르면 참여자마다 자기 진행 상황과 체크리스트·일정 계획을 따로 적을 수 있어요.</p>
      ${open.length ? `<div class="dl-list card">${open.map(row).join('')}</div>` : emptyState('calendar-check', '다가오는 마감이 없어요', '위에서 마감을 추가해 보세요.')}
      ${done.length ? `<details class="dl-done"><summary>완료한 마감 ${done.length}</summary><div class="dl-list card">${done.map(row).join('')}</div></details>` : ''}`;
    body.querySelector('#dl-add').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try { await rpc('room_deadline_save', { p_room: room.id, p_id: null, p_title: f.title.value.trim(), p_due: f.due.value, p_note: f.note.value.trim(), p_done: false }); load(); } catch (er) { toast(errMsg(er), 'error'); }
    };
    const find = (el) => list.find((d) => d.id === el.closest('[data-id]').dataset.id);
    // ----- 참여자별 진행 계획 -----
    const ofPlan = (el) => list.find((d) => d.id === el.closest('[data-plan-of]')?.dataset.planOf);
    // focus: 다시 그린 뒤 그 마감의 추가 칸에 커서를 둘지 (고치기·끌어서 옮기기에서는 안 둠: 휴대폰 자판이 뜨지 않게)
    const savePlan = async (d, patch, focus = true) => {
      const cur = d.plans.find((p) => p.mine) || { status: 'todo', items: [] };
      const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
      try { await rpc('room_deadline_plan_set', { p_deadline: d.id, p_status: next.status, p_items: next.items }); focusAdd = focus ? d.id : null; await load(); } catch (er) { toast(errMsg(er), 'error'); load(); }
    };
    savePlanOf = (d, patch) => savePlan(d, patch, false);
    body.querySelectorAll('[data-plans]').forEach((b) => b.addEventListener('click', () => {
      const id = b.closest('[data-id]').dataset.id;
      if (opened.has(id)) opened.delete(id); else opened.add(id);
      load();
    }));
    body.querySelectorAll('[data-pl-new]').forEach((b) => b.addEventListener('click', () => {
      const d = list.find((x) => x.id === b.closest('.dl-plans').previousElementSibling.dataset.id);
      savePlan(d, { status: 'todo', items: [] });
    }));
    body.querySelectorAll('[data-pl-st]').forEach((sel) => sel.addEventListener('change', () => savePlan(ofPlan(sel), { status: sel.value })));
    body.querySelectorAll('[data-pl-add]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      const d = ofPlan(f); const t = f.t.value.trim();
      if (!t) return;
      const items = d.plans.find((p) => p.mine)?.items || [];
      if (items.length >= 50) { toast('계획은 50개까지 적을 수 있어요', 'error'); return; }
      savePlan(d, { items: [...items, { id: crypto.randomUUID(), t, d: f.d.value || '', done: false }], status: d.plans.find((p) => p.mine)?.status === 'todo' ? 'doing' : undefined });
    }));
    body.querySelectorAll('[data-pi-tick]').forEach((c) => c.addEventListener('change', () => {
      const d = ofPlan(c); const id = c.closest('[data-pi]').dataset.pi;
      const items = (d.plans.find((p) => p.mine)?.items || []).map((x) => (x.id === id ? { ...x, done: c.checked } : x));
      // 모두 끝내면 '완료', 하나라도 하면 '진행 중'
      const st = items.every((x) => x.done) ? 'done' : items.some((x) => x.done) ? 'doing' : undefined;
      savePlan(d, { items, ...(st ? { status: st } : {}) });
    }));
    body.querySelectorAll('[data-pi-edit]').forEach((b) => b.addEventListener('click', async () => {
      const d = ofPlan(b); const id = b.closest('[data-pi]').dataset.pi;
      const items = d.plans.find((p) => p.mine)?.items || [];
      const x = items.find((it) => it.id === id); if (!x) return;
      const v = await modal({
        title: '계획 고치기',
        body: `<div class="form"><label class="lbl" for="pe-t">할 일</label><input class="input" id="pe-t" maxlength="200" value="${esc(x.t)}">
          <label class="lbl" for="pe-d">날짜 (선택)</label><input class="input" id="pe-d" type="date" value="${esc(x.d || '')}" max="${esc(d.due)}"></div>`,
        actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', icon: 'check', value: (w) => {
          const t = w.querySelector('#pe-t').value.trim();
          if (!t) { toast('할 일을 적어 주세요', 'error'); return false; }
          return { t, d: w.querySelector('#pe-d').value || '' };
        } }],
      });
      if (!v) return;
      savePlanOf(d, { items: items.map((it) => (it.id === id ? { ...it, ...v } : it)) });
    }));
    body.querySelectorAll('[data-pi-del]').forEach((b) => b.addEventListener('click', () => {
      const d = ofPlan(b); const id = b.closest('[data-pi]').dataset.pi;
      savePlan(d, { items: (d.plans.find((p) => p.mine)?.items || []).filter((x) => x.id !== id) });
    }));
    body.querySelectorAll('[data-pl-clear]').forEach((b) => b.addEventListener('click', async () => {
      const d = ofPlan(b);
      if (!(await confirmBox('이 마감의 내 진행 계획을 지울까요?', '지우기', true))) return;
      try { await rpc('room_deadline_plan_clear', { p_deadline: d.id }); load(); } catch (er) { toast(errMsg(er), 'error'); }
    }));
    if (focusAdd) { body.querySelector(`[data-pl-add="${CSS.escape(focusAdd)}"] input[name="t"]`)?.focus(); focusAdd = null; }
    body.querySelectorAll('[data-done]').forEach((c) => c.addEventListener('change', async () => {
      const d = find(c);
      try { await rpc('room_deadline_save', { p_room: room.id, p_id: d.id, p_title: d.title, p_due: d.due, p_note: d.note, p_done: c.checked }); load(); } catch (er) { toast(errMsg(er), 'error'); }
    }));
    body.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', async () => {
      const d = find(b);
      const v = await modal({
        title: '마감 고치기',
        body: `<div class="form"><label class="lbl" for="de-t">마감 이름</label><input class="input" id="de-t" maxlength="120" value="${esc(d.title)}">
          <label class="lbl" for="de-d">날짜</label><input class="input" id="de-d" type="date" value="${esc(d.due)}">
          <label class="lbl" for="de-n">메모</label><input class="input" id="de-n" maxlength="300" value="${esc(d.note)}"></div>`,
        actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', icon: 'check', value: (w) => ({ t: w.querySelector('#de-t').value.trim(), d: w.querySelector('#de-d').value, n: w.querySelector('#de-n').value.trim() }) }],
      });
      if (!v?.t || !v.d) return;
      try { await rpc('room_deadline_save', { p_room: room.id, p_id: d.id, p_title: v.t, p_due: v.d, p_note: v.n, p_done: d.done }); load(); } catch (er) { toast(errMsg(er), 'error'); }
    }));
    body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const d = find(b);
      if (!(await confirmBox(`'${d.title}' 마감을 지울까요?`, '삭제', true))) return;
      try { await rpc('room_deadline_delete', { p_id: d.id }); load(); } catch (er) { toast(errMsg(er), 'error'); }
    }));
  };
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  load();
}

// ----- 매일 투두 -----
const DOWS = ['일', '월', '화', '수', '목', '금', '토'];
async function tabTodo(body, room, ctx, q) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(q.get('d') || '') ? q.get('d') : today();
  const href = (d) => `#/room/${esc(room.id)}?tab=todo${d === today() ? '' : `&d=${d}`}`;
  // 반복 일정(루틴) 입력 상태: 켜짐 여부, 요일(0=일), 쓰던 글
  let rep = false; let dows = [0, 1, 2, 3, 4, 5, 6]; let draft = '';
  let shown = []; // 마지막으로 그린 투두 목록
  // 내 투두·루틴 끌어서 순서 바꾸기 (순서는 사람마다 따로 저장)
  attachListDrag(body, {
    item: '.td-me .td-row',
    onDrop: async (ids) => {
      try { await rpc('room_todo_reorder', { p_room: room.id, p_day: day, p_ids: ids }); } catch (er) { toast(errMsg(er), 'error'); }
      await load();
    },
  });
  const load = async () => {
    let list;
    try { list = await rpc('room_todos', { p_room: room.id, p_day: day }); } catch (e) { body.innerHTML = emptyState('cloud-off', '투두를 불러오지 못했어요', errMsg(e)); return; }
    if (!ctx.alive) return;
    shown = list;
    const mine = list.filter((t) => t.mine);
    const others = new Map();
    list.filter((t) => !t.mine).forEach((t) => { if (!others.has(t.nick)) others.set(t.nick, []); others.get(t.nick).push(t); });
    const prog = (ts) => `<span class="muted small">${ts.filter((t) => t.done).length}/${ts.length}</span>`;
    const dowText = (ds) => (!ds || !ds.length ? '매일' : ds.map((d) => DOWS[d]).join('·'));
    const item = (t, edit) => `<li class="td-row ${t.done ? 'done' : ''} ${t.routine ? 'td-rt' : ''}" data-id="${esc(t.id)}" ${t.routine ? 'data-routine' : ''}>
        ${edit && mine.length > 1 ? dragHandle(icon('grip-vertical', 14)) : ''}
        <label class="dl-check"><input type="checkbox" ${edit ? 'data-tick' : 'disabled'} ${t.done ? 'checked' : ''} aria-label="완료"><span></span></label>
        <span class="td-t">${esc(t.body)}${t.routine ? ` <span class="td-rep" title="반복 일정 (${dowText(t.dows)})">${icon('repeat', 12)} ${dowText(t.dows)}</span>` : ''}</span>
        ${edit ? `<button type="button" class="icon-btn sm td-ed" data-ed aria-label="고치기" title="고치기">${icon('pencil', 14)}</button>` : ''}
        ${edit ? `<button type="button" class="icon-btn sm danger" data-del aria-label="${t.routine ? '루틴 그만두기' : '지우기'}" title="${t.routine ? '루틴 그만두기' : '지우기'}">${icon('x', 14)}</button>` : ''}
      </li>`;
    body.innerHTML = `
      <div class="td-nav">
        <a class="icon-btn" href="${href(addDays(day, -1))}" aria-label="전날">${icon('chevron-left', 18)}</a>
        <b>${dayText(day)}${day === today() ? ' (오늘)' : ''}</b>
        <a class="icon-btn" href="${href(addDays(day, 1))}" aria-label="다음 날">${icon('chevron-right', 18)}</a>
        ${day !== today() ? `<a class="btn ghost sm" href="${href(today())}">오늘로</a>` : ''}
      </div>
      <div class="td-grid">
        <section class="td-card card td-me"><h3>${icon('user', 16)} 나 (${esc(room.nick)}) ${prog(mine)}</h3>
          <ul class="td-list">${mine.map((t) => item(t, true)).join('')}</ul>
          <form id="td-add" class="td-add-wrap">
            <div class="td-add"><input class="input" name="b" maxlength="200" placeholder="${rep ? '매일 할 루틴을 적고 Enter' : '할 일을 적고 Enter'}" autocomplete="off"><button class="btn primary sm" aria-label="추가">${icon('plus', 16)}</button></div>
            <div class="td-rep-row">
              <button type="button" class="btn ghost sm ${rep ? 'on' : ''}" id="td-rep" aria-pressed="${rep}">${icon('repeat', 14)} 반복 일정(루틴)${rep ? ' 켜짐' : ''}</button>
              ${rep ? `<span class="td-dows" role="group" aria-label="반복 요일">${DOWS.map((n, i) => `<label class="td-dow"><input type="checkbox" value="${i}" ${dows.includes(i) ? 'checked' : ''}><span>${n}</span></label>`).join('')}</span>` : ''}
            </div>
            ${rep ? `<p class="muted small">${icon('info', 12)} ${day === today() ? '오늘' : dayText(day)}부터 고른 요일마다 목록에 나와요. 체크는 날마다 따로 해요.</p>` : ''}
            ${mine.length > 1 ? `<p class="muted small">${icon('grip-vertical', 12)} 왼쪽 손잡이를 끌어 순서를 바꾸고, ${icon('pencil', 12)}로 내용을 고칠 수 있어요.</p>` : ''}
          </form>
        </section>
        ${[...others].map(([nick, ts]) => `<section class="td-card card"><h3>${icon('user', 16)} ${esc(nick)} ${prog(ts)}</h3><ul class="td-list">${ts.map((t) => item(t, false)).join('')}</ul></section>`).join('')}
      </div>
      ${others.size ? '' : '<p class="muted small">다른 참여자가 이 날 쓴 투두는 여기에 함께 보여요.</p>'}`;
    const inp = body.querySelector('#td-add input[name="b"]');
    body.querySelector('#td-rep').onclick = () => { draft = inp.value; rep = !rep; load().then(() => body.querySelector('#td-add input[name="b"]')?.focus()); };
    inp.value = draft;
    body.querySelectorAll('.td-dow input').forEach((c) => c.addEventListener('change', () => {
      dows = [...body.querySelectorAll('.td-dow input:checked')].map((x) => +x.value);
    }));
    body.querySelector('#td-add').onsubmit = async (e) => {
      e.preventDefault();
      const b = inp.value.trim(); if (!b) return;
      if (rep && !dows.length) { toast('반복할 요일을 하나 이상 골라 주세요', 'error'); return; }
      inp.disabled = true;
      try {
        if (rep) await rpc('room_routine_add', { p_room: room.id, p_day: day, p_body: b, p_dows: dows.length === 7 ? [] : dows });
        else await rpc('room_todo_add', { p_room: room.id, p_day: day, p_body: b });
        draft = ''; await load(); body.querySelector('#td-add input[name="b"]')?.focus();
      } catch (er) { toast(errMsg(er), 'error'); inp.disabled = false; }
    };
    body.querySelectorAll('[data-tick]').forEach((c) => c.addEventListener('change', async () => {
      const li = c.closest('[data-id]');
      try {
        if (li.hasAttribute('data-routine')) await rpc('room_routine_check', { p_id: li.dataset.id, p_day: day, p_done: c.checked });
        else await rpc('room_todo_set', { p_id: li.dataset.id, p_body: null, p_done: c.checked });
        li.classList.toggle('done', c.checked); load();
      } catch (er) { toast(errMsg(er), 'error'); }
    }));
    body.querySelectorAll('.td-me [data-ed]').forEach((b) => b.addEventListener('click', async () => {
      const t = shown.find((x) => x.id === b.closest('[data-id]').dataset.id); if (!t) return;
      const ds = !t.dows || !t.dows.length ? [0, 1, 2, 3, 4, 5, 6] : t.dows;
      const v = await modal({
        title: t.routine ? '루틴 고치기' : '투두 고치기',
        body: `<div class="form"><label class="lbl" for="te-b">${t.routine ? '루틴' : '할 일'}</label><input class="input" id="te-b" maxlength="200" value="${esc(t.body)}">
          ${t.routine ? `<label class="lbl">반복 요일</label><span class="td-dows" role="group" aria-label="반복 요일">${DOWS.map((n, i) => `<label class="td-dow"><input type="checkbox" value="${i}" ${ds.includes(i) ? 'checked' : ''}><span>${n}</span></label>`).join('')}</span>
          <p class="muted small">${icon('info', 12)} 요일을 바꾸면 지난 날 목록에도 바뀐 요일대로 보여요. 체크 기록은 그대로예요.</p>` : ''}</div>`,
        actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', icon: 'check', value: (w) => {
          const nb = w.querySelector('#te-b').value.trim();
          if (!nb) { toast('내용을 적어 주세요', 'error'); return false; }
          const nd = [...w.querySelectorAll('.td-dow input:checked')].map((x) => +x.value);
          if (t.routine && !nd.length) { toast('반복할 요일을 하나 이상 골라 주세요', 'error'); return false; }
          return { b: nb, d: nd };
        } }],
      });
      if (!v) return;
      try {
        if (t.routine) await rpc('room_routine_edit', { p_id: t.id, p_body: v.b, p_dows: v.d.length === 7 ? [] : v.d });
        else await rpc('room_todo_set', { p_id: t.id, p_body: v.b, p_done: null });
        load();
      } catch (er) { toast(errMsg(er), 'error'); }
    }));
    body.querySelectorAll('.td-me [data-del]').forEach((b) => b.addEventListener('click', async () => {
      const li = b.closest('[data-id]');
      try {
        if (li.hasAttribute('data-routine')) {
          if (!(await confirmBox(`이 루틴을 ${day === today() ? '오늘' : dayText(day)}부터 그만둘까요? 지난 날의 체크 기록은 남아요.`, '그만두기', true))) return;
          await rpc('room_routine_stop', { p_id: li.dataset.id, p_day: day });
        } else await rpc('room_todo_delete', { p_id: li.dataset.id });
        load();
      } catch (er) { toast(errMsg(er), 'error'); }
    }));
  };
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  load();
  // 다른 참여자의 체크가 보이도록 화면이 보일 때 1분마다 새로 고침
  ctx.timers.push(setInterval(() => { if (document.visibilityState === 'visible' && !body.contains(document.activeElement)) load(); }, 60000));
}

// ----- 채팅 -----
function tabChat(body, room, ctx, q) {
  // 전체 채팅 / 1:1 채팅 (?with=상대ID). 1:1 메시지는 두 사람만 볼 수 있어요
  const peerId = q?.get('with') || null;
  const peerMember = peerId ? room.members.find((m) => m.id === peerId && !m.me) : null;
  const peer = peerId ? { id: peerId, nick: peerMember?.nick || '나간 참여자', member: !!peerMember } : null;
  const href = (id) => `#/room/${esc(room.id)}?tab=chat${id ? `&with=${esc(id)}` : ''}`;
  const others = room.members.filter((m) => !m.me);
  const muteKey = peer ? peer.id : 'group';
  body.innerHTML = `<div class="chat-bar">
      <button type="button" class="btn ghost sm" id="ch-mute" hidden></button>
      <button type="button" class="btn ghost sm" id="ch-mute-all" hidden></button>
      ${Notify.enabled() ? '' : `<button type="button" class="btn ghost sm" id="ch-notify">${icon('bell-ring', 14)} 기기 알림 켜기</button>`}
    </div>
    <div class="chat-rooms fsel" id="ch-peers" role="tablist" aria-label="채팅 상대">
      <a class="fsel-c ${peer ? '' : 'on'}" href="${href(null)}" data-mk="group">${icon('users', 14)} 전체 채팅<span class="ch-off" hidden>${icon('bell-off', 12)}</span></a>
      ${others.map((m) => `<a class="fsel-c ${peer?.id === m.id ? 'on' : ''}" href="${href(m.id)}" data-peer="${esc(m.id)}" data-mk="${esc(m.id)}">${icon('user', 14)} ${esc(m.nick)}<span class="ch-off" hidden>${icon('bell-off', 12)}</span><span class="nbadge" hidden></span></a>`).join('')}
      ${peer && !peer.member ? `<a class="fsel-c on" href="${href(peer.id)}">${icon('user', 14)} ${esc(peer.nick)}</a>` : ''}
    </div>
    ${others.length ? '' : `<p class="muted small">${icon('info', 13)} 다른 참여자가 들어오면 이름을 눌러 1:1 채팅을 할 수 있어요.</p>`}
    <div class="chat card">
      <div class="chat-log" id="ch-log" aria-live="polite"><button type="button" class="btn ghost sm chat-more" id="ch-more" hidden>${icon('chevron-up', 15)} 이전 대화</button><div id="ch-msgs"></div></div>
      <form class="chat-in" id="ch-form"><textarea class="input" name="m" rows="1" maxlength="1000" placeholder="${peer ? `${esc(peer.nick)} 님에게 1:1 메시지` : '전체에게 메시지 보내기'}" ${peer && !peer.member ? 'disabled' : ''} title="Enter 보내기 · Shift+Enter 줄바꿈" aria-label="메시지 (Enter 보내기, Shift+Enter 줄바꿈)"></textarea><button class="btn primary" aria-label="보내기">${icon('send', 17)}</button></form>
    </div>
    <p class="muted small">${icon('info', 13)} ${peer ? `<b>${esc(peer.nick)}</b> 님과 나만 볼 수 있는 1:1 채팅이에요. 작업실 주인도 볼 수 없어요.${peer.member ? '' : ' 상대가 작업실을 나가서 더 보낼 수 없어요.'}` : '참여자 모두가 보는 전체 채팅이에요.'} 작업실마다 최근 3000개까지 보관해요.</p>`;
  // 1:1 상대별 안 읽은 수
  const dmBadges = async () => {
    try {
      const list = await rpc('room_dm_list', { p_room: room.id });
      if (!ctx.alive) return;
      list.forEach((d) => { const b = body.querySelector(`[data-peer="${CSS.escape(d.id)}"] .nbadge`); if (b) { b.textContent = d.unread > 99 ? '99+' : String(d.unread); b.hidden = !(+d.unread) || d.id === peer?.id; } });
    } catch { /* 조용히 */ }
  };
  // 채팅방별 알림 끄기 (이 기기만이 아니라 내 계정 전체에 적용)
  let mutes = {};
  const isMuted = (k) => (k === 'group' ? !!mutes.group : !!mutes.dm?.[k]);
  const paintMute = () => {
    const b = body.querySelector('#ch-mute'); const a = body.querySelector('#ch-mute-all');
    const off = isMuted(muteKey);
    b.hidden = false; a.hidden = false;
    b.innerHTML = `${icon(off ? 'bell-off' : 'bell', 14)} ${peer ? `${esc(peer.nick)} 님 1:1` : '전체 채팅'} 알림 ${off ? '꺼짐' : '켜짐'}`;
    b.classList.toggle('on', off);
    b.title = off ? '눌러서 이 채팅방 알림 켜기' : '눌러서 이 채팅방 알림 끄기';
    a.innerHTML = `${icon(mutes.all ? 'bell-off' : 'bell', 14)} 이 작업실 채팅 알림 ${mutes.all ? '모두 꺼짐' : '모두 끄기'}`;
    a.classList.toggle('on', !!mutes.all);
    body.querySelectorAll('[data-mk]').forEach((x) => { x.querySelector('.ch-off').hidden = !(mutes.all || isMuted(x.dataset.mk)); });
  };
  const setMute = async (target, on) => {
    try { mutes = (await rpc('room_chat_mute_set', { p_room: room.id, p_target: target, p_mute: on })) || {}; paintMute(); toast(on ? '알림을 껐어요' : '알림을 켰어요', 'ok'); } catch (e) { toast(errMsg(e), 'error'); }
  };
  rpc('room_chat_mutes', { p_room: room.id }).then((m) => { if (!ctx.alive) return; mutes = m || {}; paintMute(); }).catch(() => {});
  body.querySelector('#ch-mute').onclick = () => setMute(muteKey, !isMuted(muteKey));
  body.querySelector('#ch-mute-all').onclick = () => setMute('all', !mutes.all);
  body.querySelector('#ch-notify')?.addEventListener('click', async (e) => { if (await Notify.enable()) { e.target.closest('button').remove(); toast('이 기기에서 채팅 알림을 받아요', 'ok'); } });

  const log = body.querySelector('#ch-log');
  const msgs = body.querySelector('#ch-msgs');
  let last = 0; let first = 0; let busy = false;
  const msgHtml = (m, prev) => {
    const day = new Date(m.at).toDateString();
    const sep = !prev || new Date(prev.at).toDateString() !== day ? `<div class="chat-day">${new Date(m.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })}</div>` : '';
    const same = prev && prev.user === m.user && !sep && new Date(m.at) - new Date(prev.at) < 300000;
    return `${sep}<div class="msg ${m.mine ? 'me' : ''} ${same ? 'cont' : ''}" data-id="${m.id}">
      ${same || m.mine ? '' : `<span class="msg-nick">${esc(m.nick)}</span>`}
      <span class="msg-b">${esc(m.body).replace(/\n/g, '<br>')}</span><span class="msg-t"><span class="msg-r"></span>${clock(m.at)}</span>
      ${m.mine || (room.role === 'owner' && !peer) ? `<button type="button" class="msg-x" data-del title="지우기" aria-label="메시지 지우기">${icon('x', 12)}</button>` : ''}
    </div>`;
  };
  let all = [];
  // 읽음 표시: 전체 채팅은 '읽은 사람 수', 1:1은 내 메시지에 '읽음 / 안 읽음'
  let reads = null;
  const paintReads = () => {
    if (!reads) return;
    if (peer) {
      const pr = +reads.peer_read || 0;
      const mine = all.filter((m) => m.mine);
      const lastRead = [...mine].reverse().find((m) => m.id <= pr);
      msgs.querySelectorAll('.msg').forEach((el) => {
        const m = all.find((x) => x.id === +el.dataset.id); const r = el.querySelector('.msg-r');
        if (!m || !r) return;
        const unread = m.mine && m.id > pr;
        r.textContent = !m.mine ? '' : unread ? '안 읽음' : m === lastRead ? '읽음' : '';
        r.className = `msg-r ${unread ? 'unread' : ''}`;
      });
      return;
    }
    msgs.querySelectorAll('.msg').forEach((el) => {
      const m = all.find((x) => x.id === +el.dataset.id); const r = el.querySelector('.msg-r');
      if (!m || !r) return;
      const who = reads.filter((x) => x.user !== m.user && +x.read >= m.id);
      const left = reads.filter((x) => x.user !== m.user).length - who.length;
      r.textContent = who.length ? `${who.length}명 읽음` : '';
      r.className = 'msg-r';
      r.title = who.length ? `읽음: ${who.map((x) => x.nick).join(', ')}${left > 0 ? ` · 안 읽음 ${left}명` : ''}` : '';
    });
  };
  const loadReads = async () => {
    try { const r = await rpc('room_chat_reads', { p_room: room.id, p_peer: peer?.id || null }); if (!ctx.alive) return; reads = r; paintReads(); } catch { /* 조용히 */ }
  };
  const render = (stick) => {
    msgs.innerHTML = all.map((m, i) => msgHtml(m, all[i - 1])).join('') || '<p class="muted center pad">첫 메시지를 보내 보세요.</p>';
    paintReads();
    if (stick) log.scrollTop = log.scrollHeight;
  };
  const poll = async (initial = false) => {
    if (busy || !ctx.alive) return;
    busy = true;
    try {
      const got = await rpc('room_chat_since', { p_room: room.id, p_after: last, p_peer: peer?.id || null });
      if (!ctx.alive) return;
      if (got.length) {
        const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        all = all.concat(got.filter((m) => !all.some((x) => x.id === m.id)));
        last = all[all.length - 1].id; first = all[0].id;
        render(initial || atBottom || got.some((m) => m.mine));
        if (initial) body.querySelector('#ch-more').hidden = got.length < 50;
        refreshRoomBadge();
      } else if (initial) render(true);
      loadReads();
    } catch (e) { if (initial) msgs.innerHTML = emptyState('cloud-off', '채팅을 불러오지 못했어요', errMsg(e)); } finally { busy = false; }
  };
  body.querySelector('#ch-more').onclick = async (e) => {
    try {
      const older = await rpc('room_chat_before', { p_room: room.id, p_before: first, p_peer: peer?.id || null });
      if (older.length) { const h = log.scrollHeight; all = older.concat(all); first = all[0].id; render(false); log.scrollTop = log.scrollHeight - h; }
      e.target.closest('button').hidden = older.length < 50;
    } catch (er) { toast(errMsg(er), 'error'); }
  };
  const form = body.querySelector('#ch-form');
  const ta = form.m;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(140, ta.scrollHeight + 2)}px`; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const m = ta.value.trim(); if (!m) return;
    ta.value = ''; grow();
    try { await rpc('room_chat_send', { p_room: room.id, p_body: m, p_to: peer?.id || null }); await poll(); } catch (er) { ta.value = m; toast(errMsg(er), 'error'); }
    ta.focus();
  };
  msgs.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    const id = +b.closest('[data-id]').dataset.id;
    if (!(await confirmBox('이 메시지를 지울까요?', '삭제', true))) return;
    try { await rpc('room_chat_delete', { p_id: id }); all = all.filter((m) => m.id !== id); render(false); } catch (er) { toast(errMsg(er), 'error'); }
  });
  poll(true);
  dmBadges();
  // 새 메시지 확인: 화면이 보일 때 4초마다, 1:1 안 읽은 수는 12초마다 (안 보이면 쉼)
  let tick = 0;
  ctx.timers.push(setInterval(() => { if (document.visibilityState !== 'visible') return; poll(); if (++tick % 3 === 0) dmBadges(); }, 4000));
}

// ----- 참여자 · 설정 -----
function tabMembers(body, room, redraw) {
  const owner = room.role === 'owner';
  body.innerHTML = `
    ${owner ? `<section class="card pad room-code">
      <h3>${icon('key-round', 17)} 참여 코드</h3>
      <p class="muted small">이 코드를 받은 사람은 공동작업실 메뉴의 '참여 코드'에서 들어올 수 있어요. 코드는 주인에게만 보여요.</p>
      <div class="share-link"><input class="input" readonly value="${esc(room.join_code)}" id="rm-code" aria-label="참여 코드"><button class="btn primary" id="rm-copy">${icon('copy', 15)} 복사</button></div>
      <p>${room.join_open ? `<span class="chip ok">${icon('circle-check', 12)} 참여 받는 중</span>` : `<span class="chip">${icon('lock', 12)} 참여 닫힘</span>`}
        <button class="btn ghost sm" id="rm-regen">${icon('refresh-cw', 14)} 새 코드로 바꾸기</button></p>
    </section>` : ''}
    <section class="card pad">
      <h3>${icon('users', 17)} 참여자 ${room.members.length}명 <span class="muted small">/ 30</span></h3>
      <ul class="mem-list">${room.members.map((m) => `<li data-u="${esc(m.id)}"><span class="mem-av">${esc((m.nick || '?').slice(0, 1))}</span><b>${esc(m.nick)}</b>${m.role === 'owner' ? ` <span class="chip">${icon('crown', 11)} 주인</span>` : ''}${m.me ? ' <span class="chip">나</span>' : ''}
        <span class="grow"></span><span class="muted small">${timeAgo(m.joined_at)} 참여</span>
        ${m.me ? '' : `<a class="btn ghost sm" href="#/room/${esc(room.id)}?tab=chat&with=${esc(m.id)}">${icon('message-circle', 14)}<span class="hide-m">1:1 채팅</span></a>`}
        ${owner && !m.me ? `<button type="button" class="btn ghost sm danger" data-kick>${icon('user-x', 14)}<span class="hide-m">내보내기</span></button>` : ''}</li>`).join('')}</ul>
    </section>
    <section class="card pad room-actions">
      <button class="btn ghost" id="rm-nick">${icon('pencil', 15)} 내 닉네임 바꾸기</button>
      ${owner ? `<button class="btn ghost" id="rm-edit">${icon('settings-2', 15)} 작업실 정보 · 참여 받기</button><button class="btn ghost danger" id="rm-del">${icon('trash', 15)} 작업실 지우기</button>`
    : `<button class="btn ghost danger" id="rm-leave">${icon('log-out', 15)} 작업실 나가기</button>`}
    </section>`;
  const $ = (s) => body.querySelector(s);
  $('#rm-copy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(room.join_code); toast('참여 코드를 복사했어요', 'ok'); } catch { $('#rm-code').select(); } });
  $('#rm-regen')?.addEventListener('click', async () => {
    if (!(await confirmBox('새 참여 코드를 만들까요? 예전 코드로는 더 이상 들어올 수 없어요.', '새 코드'))) return;
    try { await rpc('room_new_code', { p_room: room.id }); toast('새 코드를 만들었어요', 'ok'); redraw(); } catch (e) { toast(errMsg(e), 'error'); }
  });
  body.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', async () => {
    const li = b.closest('[data-u]'); const m = room.members.find((x) => x.id === li.dataset.u);
    if (!(await confirmBox(`${m.nick} 님을 작업실에서 내보낼까요? 이 사람의 투두는 지워지고, 쓴 글은 남아요. 다시 들어오지 못하게 하려면 참여 코드도 바꿔 주세요.`, '내보내기', true))) return;
    try { await rpc('room_kick', { p_room: room.id, p_user: m.id }); toast('내보냈어요', 'ok'); redraw(); } catch (e) { toast(errMsg(e), 'error'); }
  }));
  $('#rm-nick').onclick = async () => {
    const v = await modal({
      title: '이 작업실에서 쓸 닉네임',
      body: `<div class="form"><input class="input" id="nk" maxlength="20" value="${esc(room.nick)}"></div>`,
      actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', icon: 'check', value: (w) => w.querySelector('#nk').value.trim() || false }],
    });
    if (!v) return;
    try { await rpc('room_set_nick', { p_room: room.id, p_nick: v }); toast('닉네임을 바꿨어요', 'ok'); redraw(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  $('#rm-edit')?.addEventListener('click', async () => {
    const v = await roomDialog(room);
    if (!v) return;
    try { await rpc('room_update', { p_room: room.id, p_name: v.name, p_descr: v.descr, p_color: v.color, p_join_open: v.open }); toast('저장했어요', 'ok'); redraw(); } catch (e) { toast(errMsg(e), 'error'); }
  });
  $('#rm-del')?.addEventListener('click', async () => {
    const v = await modal({
      title: '작업실 지우기',
      body: `<p>'${esc(room.name)}' 작업실의 <b>모든 글 · 마감 · 투두 · 채팅</b>이 참여자 모두에게서 지워지고 되돌릴 수 없어요.</p><p class="muted small">확인을 위해 작업실 이름을 적어 주세요.</p><input class="input" id="rdel" autocomplete="off">`,
      actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '지우기', cls: 'danger', icon: 'trash', value: (w) => (w.querySelector('#rdel').value.trim() === room.name ? true : (toast('작업실 이름이 맞지 않아요', 'error'), false)) }],
    });
    if (!v) return;
    try { await removeRoomFolder(room.id).catch(() => {}); await rpc('room_delete', { p_room: room.id }); dropRoomLinks(room.id); toast('작업실을 지웠어요', 'ok'); location.hash = '#/rooms'; } catch (e) { toast(errMsg(e), 'error'); }
  });
  $('#rm-leave')?.addEventListener('click', async () => {
    if (!(await confirmBox(`'${room.name}' 작업실에서 나갈까요? 내 투두와 비공개 글은 지워지고, 공개·비밀번호 글은 남아요. 다시 들어오려면 참여 코드가 필요해요.`, '나가기', true))) return;
    try { await rpc('room_leave', { p_room: room.id }); dropRoomLinks(room.id); toast('작업실에서 나왔어요', 'ok'); location.hash = '#/rooms'; refreshRoomBadge(); } catch (e) { toast(errMsg(e), 'error'); }
  });
}
