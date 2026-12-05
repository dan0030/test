// 공동작업실 문서를 개인 작업실과 같은 에디터로 쓰기
// - 캐릭터·세계관(위키 에디터), 연성(회차별 글쓰기 에디터)
// - 작업실 글을 불러와 기록 목록에는 안 보이는 '작업실 항목'(it.room)으로 잠깐 올려 두고,
//   에디터가 고치면 store.roomHook 이 개인 저장소 대신 작업실 서버에 저장 (버전으로 동시 편집 충돌 확인)
import { store, get } from '../store.js';
import { toast, modal, htmlToText, icon, esc } from '../ui.js';
import { wikiText } from './wiki.js';
import { rpc } from './room-rpc.js';

export const EDITOR_KINDS = ['character', 'world', 'story'];
const sb = () => store.sb;
const cid = () => crypto.randomUUID().slice(0, 8);
const MAP_KEY = (id) => `onote-rdoc-${id}`;
// 개인 기록에만 의미 있는 칸 (작업실에 저장하지 않음)
const PRIVATE_KEYS = ['folders', 'bookmarked', 'tplDraft', 'roomLinks'];
export const cleanDocData = (d) => { const o = { ...(d || {}) }; PRIVATE_KEYS.forEach((k) => delete o[k]); return o; };

function defaults(kind, title) {
  if (kind === 'story') return { title, summary: '', status: '구상 중', chapters: [{ id: cid(), title: '1화', html: '' }], goal: 0, tags: [], comments: [] };
  return { title, relations: [], category: '', tags: [], comments: [] };
}
export function charsOf(it) {
  if (it.type === 'story') return (it.data.chapters || []).reduce((n, c) => n + htmlToText(c.html || '').replace(/\s/g, '').length, 0);
  try { return (wikiText(it) || '').replace(/\s/g, '').length; } catch { return 0; }
}
export const docRoute = (kind, id, mode) => {
  if (kind === 'story') return mode === 'read' ? `#/read/${id}` : `#/s/${id}`;
  return mode === 'edit' ? `#/w/${id}/edit` : `#/w/${id}`;
};

// 작업실 글(p) → 작업실 항목으로 올리고 원래 에디터 화면으로 이동
export async function mountRoomDoc(p, roomId, mode, pw = null) {
  let folderTitle = '';
  if (p.folder_id) { try { folderTitle = (await rpc('room_pfolder_get', { p_folder: p.folder_id }))?.data?.title || ''; } catch { /* 이름 없이 */ } }
  const old = get(p.id);
  const it = {
    id: p.id,
    type: p.kind,
    data: { ...defaults(p.kind, p.title || ''), ...cleanDocData(p.data) },
    created_at: p.created_at,
    updated_at: p.updated_at,
    room: {
      id: roomId, post: p, version: p.version, canEdit: !!p.can_edit, mine: !!p.mine,
      folderId: p.folder_id, folderTitle,
      back: p.folder_id ? `#/room/${roomId}/f/${p.folder_id}?tab=${p.kind}` : `#/room/${roomId}`,
      timer: old?.room?.timer || null, saving: false, again: false, conflict: false, pw,
    },
  };
  store.items.set(it.id, it);
  try { sessionStorage.setItem(MAP_KEY(it.id), roomId); } catch { /* noop */ }
  if (!p.can_edit && mode === 'edit') mode = p.kind === 'story' ? 'read' : 'view';
  location.replace(docRoute(p.kind, it.id, mode));
}

// 새로고침 등으로 항목이 없어졌을 때 작업실 경로로 다시 열기
export function roomDocFallback(parts) {
  const id = parts[1];
  if (!id || get(id)) return false;
  let roomId = null;
  try { roomId = sessionStorage.getItem(MAP_KEY(id)); } catch { /* noop */ }
  if (!roomId) return false;
  const mode = parts[0] === 'read' ? 'read' : parts[0] === 's' || parts[2] === 'edit' ? 'edit' : 'view';
  location.replace(`#/room/${roomId}/d/${id}/${mode}`);
  return true;
}

// ---------------- 저장 ----------------
async function saveNow(it, { force = false } = {}) {
  const r = it.room;
  if (r.saving) { r.again = true; return; }
  if (r.conflict && !force) return;
  r.saving = true;
  try {
    const res = await rpc('room_post_save_data', {
      p_post: it.id, p_title: String(it.data.title || '').slice(0, 200), p_data: cleanDocData(it.data), p_chars: charsOf(it),
      p_version: r.version, p_pw: r.pw || null, p_force: force,
    });
    if (res?.error) throw new Error('room_no_edit');
    r.version = res.version; r.conflict = false;
    store.roomSaved?.(it); // 내 개인 문서와 자동 연동 중이면 그쪽도
  } catch (e) {
    const m = e?.message || '';
    if (m.includes('room_conflict')) { r.conflict = true; onConflict(it); } else if (m.includes('room_folder_locked')) toast('폴더를 만든 사람만 고칠 수 있게 잠긴 폴더예요. 고친 내용은 저장되지 않아요.', 'error');
    else if (m.includes('room_no_edit')) toast('이 문서를 고칠 권한이 없어요. 고친 내용은 저장되지 않아요.', 'error');
    else if (m.includes('too_big')) toast('문서가 너무 커요 (최대 약 1MB). 사진은 올리기로 넣어 주세요.', 'error');
    else if (m.includes('room_space')) toast('이 작업실의 글 저장 공간(30MB)이 가득 찼어요.', 'error');
    else toast('작업실에 저장하지 못했어요. 잠시 후 다시 시도해 주세요.', 'error');
  } finally {
    r.saving = false;
    if (r.again) { r.again = false; saveNow(it); }
  }
}
async function onConflict(it) {
  const v = await modal({
    title: '다른 참여자가 먼저 고쳤어요',
    body: '<p>이 문서를 고치는 동안 다른 참여자가 저장했어요.</p><ul class="share-notes"><li><b>최신 내용 불러오기</b>: 상대가 고친 내용으로 다시 열어요. 방금 고친 내용은 사라져요.</li><li><b>내 내용으로 덮어쓰기</b>: 상대가 고친 내용이 사라져요.</li></ul>',
    actions: [{ label: '덮어쓰기', cls: 'ghost danger', value: () => 'force' }, { label: '최신 내용 불러오기', cls: 'primary', icon: 'refresh-cw', value: () => 'reload' }],
  });
  if (v === 'force') saveNow(it, { force: true });
  else if (v === 'reload') {
    store.items.delete(it.id);
    const mode = /\/edit$|^#\/s\//.test(location.hash) ? 'edit' : location.hash.startsWith('#/read/') ? 'read' : 'view';
    location.replace(`#/room/${it.room.id}/d/${it.id}/${mode}`);
  }
}

store.roomHook = {
  save(it) {
    clearTimeout(it.room.timer);
    it.room.timer = setTimeout(() => saveNow(it), 1500);
  },
  async remove(it) {
    clearTimeout(it.room.timer);
    try { await rpc('room_post_delete', { p_post: it.id }); store.roomGone?.({ post: it.id }); } catch { toast('작업실 문서를 지우지 못했어요', 'error'); }
    try { sessionStorage.removeItem(MAP_KEY(it.id)); } catch { /* noop */ }
  },
};
// 창을 닫기 전에 남은 저장 보내기
window.addEventListener('pagehide', () => { store.items.forEach((it) => { if (it.room?.timer) { clearTimeout(it.room.timer); saveNow(it); } }); });

// 작업실 문서 화면 위에 붙는 안내 줄 (폴더로 돌아가기 · 권한)
export function roomDocBar(it) {
  const r = it.room;
  return `<div class="room-doc-bar" style="--rc:var(--accent)">
    ${icon('users', 15)}<span>공동작업실 문서${r.folderTitle ? ` · <b>${esc(r.folderTitle)}</b> 폴더` : ''}${r.canEdit ? (r.mine ? '' : ` · ${esc(r.post.author)}님의 문서를 함께 편집`) : ' · 읽기 전용'}. 고친 내용은 작업실에 자동 저장돼요.</span>
    <span class="grow"></span>
    ${r.mine ? `<button type="button" class="btn ghost sm" data-rdoc-set>${icon('settings-2', 14)}<span class="hide-m">공개·편집 설정</span></button>` : ''}
    <a class="btn ghost sm" href="${esc(r.back)}">${icon('arrow-left', 14)}<span>폴더로</span></a>
  </div>`;
}
