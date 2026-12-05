// 개인 작업실 문서 ↔ 공동작업실 문서 연동 (캐릭터·세계관·연성)
// - 연결 정보는 개인 문서에만 저장 (data.roomLinks). 다른 참여자에게는 보이지 않음
// - 보내기(내 문서 → 작업실) / 가져오기(작업실 → 내 문서)를 원할 때 누르거나, '자동 연동'을 켜면 한쪽을 고칠 때 다른 쪽도 따라 바뀜
// - 자동 연동 중 양쪽이 동시에 바뀌면 덮어쓰지 않고 멈춘 뒤 어느 쪽을 남길지 물어봄
// - 사진은 각자 공간으로 복사 (내 사진 ↔ 작업실 사진). 한 번 복사한 사진은 기억해 두고 다시 복사하지 않음
import { store, get, all, update, create } from '../store.js';
import { icon, esc, toast, modal, confirmBox, TYPES, timeAgo } from '../ui.js';
import { copyToRoom, copyToMine } from '../images.js';
import { rpc } from './room-rpc.js';
import { EDITOR_KINDS, cleanDocData, charsOf } from './room-docs.js';

// 연동하지 않는 칸: 개인 정보(폴더·북마크 등), 댓글(각자 따로), 관계(개인 문서끼리의 연결)
const SKIP = ['folders', 'bookmarked', 'tplDraft', 'roomLinks', 'comments', 'relations'];
const body = (d) => { const o = { ...(d || {}) }; SKIP.forEach((k) => delete o[k]); return o; };
// 키 순서와 상관없이 같은 내용이면 같은 값 (서버 jsonb는 키 순서를 바꿈)
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
const hash = (d) => { const s = canon(body(d)); let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return `${s.length}:${h >>> 0}`; };

export const linksOf = (it) => (Array.isArray(it?.data?.roomLinks) ? it.data.roomLinks : []);
export const canLink = (it) => !!it && EDITOR_KINDS.includes(it.type);
/** 이 작업실 글과 연결된 내 개인 문서 → { it, link } */
export function linkedTo(postId) {
  for (const t of EDITOR_KINDS) for (const it of all(t)) { const l = linksOf(it).find((x) => x.post === postId); if (l) return { it, link: l }; }
  return null;
}
function setLink(it, post, patch) {
  update(it.id, (d) => ({ ...d, roomLinks: linksOf({ data: d }).map((l) => (l.post === post ? { ...l, ...patch } : l)) }), { silent: true });
  return linksOf(get(it.id)).find((l) => l.post === post);
}

// 사진 참조 바꾸기 (칸에 든 참조와 글 안 data-src="oimg:…" 모두). map: 내 사진 → 작업실 사진, 한 번 복사한 건 다시 씀
async function swapAll(data, fn) {
  const json = JSON.stringify(data);
  const refs = [...new Set(json.match(/[or]img:[\w-]+\/[\w.-]+/g) || [])];
  const to = new Map();
  for (const r of refs) { try { to.set(r, await fn(r)); } catch { to.set(r, r); } }
  return JSON.parse(refs.length ? json.replace(/[or]img:[\w-]+\/[\w.-]+/g, (r) => to.get(r) || r) : json);
}
async function toRoom(link, mine) {
  const map = { ...(link.map || {}) };
  const data = await swapAll(body(mine), async (r) => {
    if (r.startsWith('rimg:')) return r;
    if (!map[r]) map[r] = await copyToRoom(link.room, r);
    return map[r];
  });
  return { data, map };
}
async function toMine(link, roomData) {
  const map = { ...(link.map || {}) };
  const back = Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
  const data = await swapAll(body(roomData), async (r) => {
    if (!r.startsWith('rimg:')) return r;
    if (back[r]) return back[r];
    const m = await copyToMine(r);
    map[m] = r; back[r] = m;
    return m;
  });
  return { data, map };
}

// 작업실 글 받기 (이미 열려 있는 작업실 항목은 버려서 다음에 새로 열리게)
async function fetchPost(post) {
  const p = await rpc('room_post_get', { p_post: post, p_pw: null });
  if (!p || p.locked) throw new Error('room_post_locked');
  return p;
}
const dropMounted = (post) => { const ri = get(post); if (ri?.room && !location.hash.includes(post)) store.items.delete(post); };

/** 내 문서 → 작업실 */
export async function push(it, link, { force = false } = {}) {
  const p = await fetchPost(link.post);
  if (!force && link.rh && hash(p.data) !== link.rh) return { conflict: true };
  const { data, map } = await toRoom(link, it.data);
  const roomData = { ...cleanDocData(p.data || {}), ...data, comments: p.data?.comments || [], relations: [] };
  const res = await rpc('room_post_save_data', {
    p_post: link.post, p_title: String(it.data.title || '').slice(0, 200), p_data: roomData, p_chars: charsOf({ type: it.type, data: roomData }),
    p_version: p.version, p_pw: null, p_force: false,
  });
  if (res?.error) throw new Error('room_no_edit');
  const ri = get(link.post);
  if (ri?.room) { ri.data = { ...ri.data, ...roomData }; ri.room.version = res.version; }
  dropMounted(link.post);
  setLink(it, link.post, { map, rh: hash(roomData), mh: hash(it.data), at: new Date().toISOString(), state: '' });
  return { ok: true };
}
/** 작업실 → 내 문서 (roomData를 주면 서버에서 다시 받지 않음) */
export async function pull(it, link, { force = false, roomData = null } = {}) {
  const rd = roomData || (await fetchPost(link.post)).data || {};
  if (!force && link.mh && hash(it.data) !== link.mh) return { conflict: true };
  const { data, map } = await toMine(link, rd);
  const keep = Object.fromEntries(SKIP.map((k) => [k, it.data[k]]).filter(([, v]) => v !== undefined));
  // 연동 칸이 아닌 것만 남기고 작업실 내용으로 바꿈
  update(it.id, () => ({ ...data, ...keep }));
  const fresh = get(it.id);
  setLink(fresh, link.post, { map, rh: hash(rd), mh: hash(fresh.data), at: new Date().toISOString(), state: '' });
  return { ok: true };
}

// ---------- 자동 연동 ----------
const timers = new Map();
const busy = new Set();
const stop = (it, link, why) => {
  setLink(it, link.post, { state: 'conflict' });
  toast(why, 'error');
  document.dispatchEvent(new CustomEvent('onote-link-change', { detail: { id: it.id } }));
};
// 내 문서를 고쳤을 때 → 잠시 뒤 작업실로
function onMineChanged(it) {
  const links = linksOf(it).filter((l) => l.auto && l.state !== 'conflict');
  if (!links.length) return;
  clearTimeout(timers.get(it.id));
  timers.set(it.id, setTimeout(async () => {
    const cur = get(it.id); if (!cur) return;
    for (const l of linksOf(cur).filter((x) => x.auto && x.state !== 'conflict')) {
      if (hash(cur.data) === l.mh || busy.has(l.post)) continue;
      busy.add(l.post);
      try {
        const r = await push(cur, l);
        if (r.conflict) stop(cur, l, `'${l.roomName || '작업실'}' 문서도 바뀌어서 자동 연동을 잠깐 멈췄어요. 문서 위의 연동 줄에서 어느 쪽을 남길지 골라 주세요.`);
      } catch (e) {
        if (isGone(e)) goneUnlink(cur, l); else toast(`작업실 문서로 보내지 못했어요: ${errText(e)}`, 'error');
      } finally { busy.delete(l.post); }
    }
  }, 2500));
}
// 작업실 문서를 저장했을 때 → 연결된 내 문서도
export async function afterRoomSave(roomItem) {
  const found = linkedTo(roomItem.id);
  if (!found || !found.link.auto || found.link.state === 'conflict') return;
  const { it, link } = found;
  const rd = cleanDocData(roomItem.data);
  if (hash(rd) === link.rh || busy.has(link.post)) return;
  busy.add(link.post);
  try {
    const r = await pull(it, link, { roomData: rd });
    if (r.conflict) stop(it, link, '내 개인 문서도 따로 바뀌어서 자동 연동을 잠깐 멈췄어요. 개인 문서 위의 연동 줄에서 어느 쪽을 남길지 골라 주세요.');
  } catch (e) {
    if (isGone(e)) goneUnlink(it, link); else toast(`내 문서에 반영하지 못했어요: ${errText(e)}`, 'error');
  } finally { busy.delete(link.post); }
}
store.roomSaved = afterRoomSave;
store.linkHook = (it) => { if (!it.room && canLink(it) && linksOf(it).some((l) => l.auto)) onMineChanged(it); };

const errText = (e) => {
  const m = e?.message || '';
  if (m.includes('room_not_member')) return '이 작업실에 더 이상 참여하고 있지 않아요';
  if (m.includes('room_post_not_found') || m.includes('room_post_locked')) return '작업실 문서를 찾을 수 없거나 볼 수 없어요';
  if (m.includes('room_no_edit') || m.includes('room_folder_locked')) return '작업실 문서를 고칠 권한이 없어요';
  if (m.includes('room_conflict')) return '다른 참여자가 방금 고쳤어요. 잠시 후 다시 시도해 주세요';
  if (m.includes('too_big')) return '문서가 너무 커요';
  return '연결에 문제가 있어요';
};

// ---------- 연결 만들기 · 끊기 ----------
export function addLink(it, { room, roomName, post, auto = false }) {
  const l = { room, roomName: roomName || '', post, auto, map: {}, rh: '', mh: '', at: '', state: '' };
  update(it.id, (d) => ({ ...d, roomLinks: [...linksOf({ data: d }).filter((x) => x.post !== post), l] }), { silent: true });
  return l;
}
export function removeLink(it, post) {
  update(it.id, (d) => ({ ...d, roomLinks: linksOf({ data: d }).filter((x) => x.post !== post) }), { silent: true });
}

// ---------- 사라진 작업실·문서와의 연결 자동으로 끊기 ----------
// 작업실이 지워졌거나 내가 나왔거나(내보내졌거나), 작업실 문서가 지워졌으면(또는 볼 수 없게 됐으면) 연결도 없앰
const isGone = (e) => /room_not_member|room_post_not_found|room_not_found/.test(e?.message || '');
// 화면에 떠 있는 그 연결의 연동 줄만 치움 (편집 중인 글은 다시 그리지 않음)
const changed = (id) => {
  document.querySelectorAll('[data-lk-post]').forEach((el) => { if (!linkedTo(el.dataset.lkPost)) el.remove(); });
  document.dispatchEvent(new CustomEvent('onote-link-change', { detail: { id } }));
};
function dropWhere(test) {
  let n = 0;
  for (const t of EDITOR_KINDS) for (const it of all(t)) {
    if (it.room) continue;
    const gone = linksOf(it).filter(test);
    if (!gone.length) continue;
    update(it.id, (d) => ({ ...d, roomLinks: linksOf({ data: d }).filter((x) => !test(x)) }), { silent: true });
    n += gone.length; changed(it.id);
  }
  return n;
}
/** 작업실 문서를 지웠을 때 */
export const dropPostLinks = (post) => dropWhere((l) => l.post === post);
/** 작업실을 지웠거나 나왔을 때 */
export const dropRoomLinks = (room) => dropWhere((l) => l.room === room);
// room-docs.js 는 이 파일을 불러오지 않으므로 store 를 거쳐 부름
store.roomGone = ({ post, room }) => (post ? dropPostLinks(post) : room ? dropRoomLinks(room) : 0);
/** 내 작업실 목록을 받았을 때: 목록에 없는 작업실과의 연결은 끊음 */
export function dropMissingRooms(rooms) {
  if (!Array.isArray(rooms)) return 0;
  const ids = new Set(rooms.map((r) => r.id));
  const n = dropWhere((l) => l.room && !ids.has(l.room));
  if (n) toast(`사라졌거나 나온 공동작업실의 문서와 연결 ${n}개를 끊었어요`);
  return n;
}
// 연동하다가 작업실·문서가 없다고 나오면 그 연결을 끊음
function goneUnlink(it, link) {
  removeLink(it, link.post);
  toast(`'${link.roomName || '작업실'}' 문서가 사라졌거나 더 이상 볼 수 없어서 연결을 끊었어요`);
  changed(it.id);
}
/** 개인 문서를 열 때 연결된 작업실 문서가 아직 있는지 조용히 확인 (문서마다 1분에 한 번) */
const checkedAt = new Map();
export async function checkLinks(it) {
  if (!store.sb || !store.user) return;
  for (const l of linksOf(it)) {
    if (Date.now() - (checkedAt.get(l.post) || 0) < 60000) continue;
    checkedAt.set(l.post, Date.now());
    try { await fetchPost(l.post); } catch (e) {
      if (isGone(e)) { const cur = get(it.id); if (cur) goneUnlink(cur, l); }
    }
  }
}

// 연동 상태·버튼 (작업실 문서 화면과 개인 문서 화면 모두)
function controls(link, side) {
  const st = link.state === 'conflict'
    ? `<span class="chip warn">${icon('triangle-exclamation-point', 12)} 양쪽이 따로 바뀜</span>`
    : link.auto ? `<span class="chip ok">${icon('refresh-cw', 12)} 자동 연동 중</span>` : `<span class="chip">${icon('link', 12)} 연결됨</span>`;
  return `${st}${link.at ? `<span class="muted small hide-m">${timeAgo(link.at)} 맞춤</span>` : ''}
    <button type="button" class="btn ghost sm" data-lk="push" title="내 개인 문서 내용으로 작업실 문서를 바꿔요">${icon('upload', 14)} ${side === 'room' ? '내 문서 → 여기' : '작업실로 보내기'}</button>
    <button type="button" class="btn ghost sm" data-lk="pull" title="작업실 문서 내용으로 내 개인 문서를 바꿔요">${icon('download', 14)} ${side === 'room' ? '여기 → 내 문서' : '작업실에서 가져오기'}</button>
    <button type="button" class="btn ghost sm ${link.auto ? 'on' : ''}" data-lk="auto">${icon('repeat', 14)} 자동 ${link.auto ? '끄기' : '켜기'}</button>
    <button type="button" class="btn ghost sm danger" data-lk="unlink" title="연결 끊기 (두 문서는 그대로 남아요)">${icon('link-2-off', 14)}</button>`;
}
async function act(kind, it, link, redraw) {
  try {
    if (kind === 'push' || kind === 'pull') {
      const msg = kind === 'push' ? '내 개인 문서 내용으로 작업실 문서를 바꿀까요? 작업실 문서의 지금 내용은 사라져요 (작업실 댓글은 남아요).' : '작업실 문서 내용으로 내 개인 문서를 바꿀까요? 개인 문서의 지금 내용은 사라져요 (폴더·관계·댓글은 남아요).';
      if (!(await confirmBox(msg, kind === 'push' ? '보내기' : '가져오기'))) return;
      toast(kind === 'push' ? '작업실로 보내는 중…' : '가져오는 중…');
      await (kind === 'push' ? push(it, link, { force: true }) : pull(it, link, { force: true }));
      toast(kind === 'push' ? '작업실 문서를 내 문서 내용으로 바꿨어요' : '내 문서를 작업실 내용으로 바꿨어요', 'ok');
    } else if (kind === 'auto') {
      const on = !link.auto;
      if (on && !link.at) { toast('자동 연동을 켜기 전에 "보내기"나 "가져오기"로 두 문서를 한 번 맞춰 주세요', 'error'); return; }
      setLink(it, link.post, { auto: on, state: '' });
      toast(on ? '자동 연동을 켰어요. 한쪽을 고치면 다른 쪽도 바뀌어요' : '자동 연동을 껐어요', 'ok');
    } else if (kind === 'unlink') {
      if (!(await confirmBox('연결을 끊을까요? 두 문서는 지금 내용 그대로 남아요.', '끊기', true))) return;
      removeLink(it, link.post);
      toast('연결을 끊었어요', 'ok');
    }
  } catch (e) {
    if (isGone(e) && get(it.id)) goneUnlink(get(it.id), link); else toast(errText(e), 'error');
  }
  redraw();
}

/** 개인 문서 화면 위 연동 줄 (연결이 있을 때만) */
export function personalBar(it) {
  const links = linksOf(it);
  if (!links.length) return '';
  return links.map((l) => `<div class="room-doc-bar link-bar" data-lk-post="${esc(l.post)}">
    ${icon('users', 15)}<span>공동작업실 <b>${esc(l.roomName || '작업실')}</b>의 문서와 연결됨</span>
    <a class="btn ghost sm" href="#/room/${esc(l.room)}/d/${esc(l.post)}/view">${icon('door-open', 14)}<span class="hide-m">작업실 문서 열기</span></a>
    <span class="grow"></span>${controls(l, 'mine')}
  </div>`).join('');
}
export function bindPersonalBar(root, it, redraw) {
  root.querySelectorAll('[data-lk-post]').forEach((bar) => bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lk]'); if (!b) return;
    const cur = get(it.id); const l = linksOf(cur).find((x) => x.post === bar.dataset.lkPost);
    if (l) act(b.dataset.lk, cur, l, redraw);
  }));
  checkLinks(it);
}

/** 작업실 문서 화면: 연동 줄 (연결된 내 문서가 있으면 버튼들, 없으면 '내 문서와 연결') */
export function roomLinkBar(roomItem) {
  if (!canLink(roomItem)) return '';
  const f = linkedTo(roomItem.id);
  if (!f) return `<div class="room-doc-bar link-bar off">${icon('link', 15)}<span>내 개인 작업실 문서와 연동할 수 있어요.</span><span class="grow"></span>
    <button type="button" class="btn ghost sm" data-lk="new">${icon('link', 14)} 내 문서와 연결</button></div>`;
  return `<div class="room-doc-bar link-bar">${icon('link', 15)}<span>내 문서 <a href="${f.it.type === 'story' ? `#/s/${esc(f.it.id)}` : `#/w/${esc(f.it.id)}`}"><b>${esc(f.it.data.title || '제목 없음')}</b></a>와 연결됨</span>
    <span class="grow"></span>${controls(f.link, 'room')}</div>`;
}
export function bindRoomLinkBar(root, roomItem, redraw) {
  root.querySelector('.link-bar')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-lk]'); if (!b) return;
    if (b.dataset.lk === 'new') { if (await connectDialog(roomItem)) redraw(); return; }
    const f = linkedTo(roomItem.id);
    if (f) act(b.dataset.lk, f.it, f.link, redraw);
  });
}

// 작업실 문서에 연결할 내 문서 고르기
async function connectDialog(roomItem) {
  const mine = all(roomItem.type).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  let roomName = '';
  try { roomName = (await rpc('room_get', { p_room: roomItem.room.id }))?.name || ''; } catch { /* 이름 없이 */ }
  const v = await modal({
    title: '내 문서와 연결하기',
    wide: true,
    body: `<div class="form">
      <p class="muted small">${icon('info', 13)} 연결하면 이 작업실 문서와 내 개인 문서를 서로 보내고 가져올 수 있고, 자동 연동을 켜면 한쪽을 고칠 때 다른 쪽도 바뀌어요. 연결 정보는 나만 알고, 다른 참여자에게는 보이지 않아요.</p>
      <label class="radio-card"><input type="radio" name="lk-how" value="new" checked><span>${icon('plus', 16)} <b>새 개인 문서로 가져오기</b><small>이 작업실 문서를 내 ${esc(TYPES[roomItem.type].label)}(으)로 복사하고 연결해요</small></span></label>
      ${mine.length ? `<label class="radio-card"><input type="radio" name="lk-how" value="pick"><span>${icon('link', 16)} <b>이미 있는 내 문서와 연결</b><small>아래에서 고른 문서와 연결만 해요. 내용은 아직 안 바뀌어요</small></span></label>
      <div class="ri-list" id="lk-list">${mine.slice(0, 300).map((i, n) => `<label class="ri-row"><input type="radio" name="lk-pick" value="${esc(i.id)}" ${n ? '' : 'checked'}><span class="type-tag">${icon(TYPES[i.type].icon, 13)} ${esc(TYPES[i.type].label)}</span><b>${esc(i.data.title || '제목 없음')}</b><span class="muted small">${timeAgo(i.updated_at)}</span></label>`).join('')}</div>` : ''}
      <label class="check"><input type="checkbox" id="lk-auto"><span>자동 연동 켜기 (한쪽을 고치면 다른 쪽도 바뀜)</span></label>
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '연결', cls: 'primary', icon: 'link',
      value: (w) => ({ how: w.querySelector('[name="lk-how"]:checked').value, pick: w.querySelector('[name="lk-pick"]:checked')?.value, auto: w.querySelector('#lk-auto').checked }),
    }],
  });
  if (!v) return false;
  const base = { room: roomItem.room.id, roomName, post: roomItem.id };
  try {
    if (v.how === 'new') {
      const it = create(roomItem.type, { title: roomItem.data.title || '' });
      const l = addLink(it, { ...base, auto: false });
      toast('내 문서로 가져오는 중…');
      await pull(get(it.id), l, { force: true });
      if (v.auto) setLink(get(it.id), l.post, { auto: true });
      toast(`내 ${TYPES[roomItem.type].label}에 새 문서로 가져와 연결했어요`, 'ok');
    } else {
      const it = get(v.pick); if (!it) return false;
      if (linkedTo(roomItem.id)) removeLink(linkedTo(roomItem.id).it, roomItem.id);
      addLink(it, { ...base, auto: false });
      toast(v.auto ? '연결했어요. 자동 연동은 보내기나 가져오기로 한 번 맞춘 뒤 켤 수 있어요' : '연결했어요. 보내기나 가져오기로 내용을 맞춰 보세요', 'ok');
    }
  } catch (e) { toast(errText(e), 'error'); return false; }
  return true;
}

/** 개인 글을 작업실로 불러오면서 바로 연결 (불러오기 창의 '원본과 연동') */
export async function linkImported(it, roomId, roomName, postId, roomData, memo) {
  if (!canLink(it)) return;
  const map = {};
  for (const [k, p] of memo || []) { try { const v = await p; if (v) map[k] = v; } catch { /* 건너뜀 */ } }
  const l = addLink(it, { room: roomId, roomName, post: postId, auto: false });
  setLink(get(it.id), l.post, { map, rh: hash(roomData), mh: hash(get(it.id).data), at: new Date().toISOString() });
}
