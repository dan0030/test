// 공동작업실 안의 캐릭터 폴더
// - 작업실 안에 캐릭터 폴더를 여러 개 만들거나, 내 캐릭터 폴더를 통째로 복사해 불러옴
// - 폴더 안: 캐릭터·세계관·연성·플롯·썰·메모 글(작업실 글) + 사진 + 커미션
//   사진·커미션은 개인 캐릭터 폴더 화면(folder-extras.js)을 그대로 쓰고, 저장만 작업실 서버로 보냄
// - 불러오기는 언제나 '복사본'. 개인 작업실 원본은 그대로이고, 다른 참여자에게는 불러온 것만 보임
import { store, all, inFolder } from '../store.js';
import { icon, esc, modal, toast, TYPES, isRef, htmlToText, debounce, emptyState, folderIcon, timeAgo, confirmBox, bgAttrs } from '../ui.js';
import { cleanInlineHtml, cleanRichHtml, richOrText } from '../form.js';
import { saveRoomImage, copyToRoom, removeRoomImages } from '../images.js';
import { newFolderDialog, membersOf, membersHTML } from '../common.js';
import { renderPhotos } from './folder-extras.js';

import { EDITOR_KINDS, cleanDocData } from './room-docs.js';
import { linkImported } from './room-link.js';
import { rpc } from './room-rpc.js';
import { loadHearts, heartHTML, bindHearts } from './room-hearts.js';
import { getViewMode, viewSwitch, bindViewSwitch, mountArchive, roomSource, renderArchiveEditor, exportDialog } from './ssul-archive.js';

const sb = () => store.sb;
const FOLDER_KEYS = ['title', 'desc', 'color', 'emoji', 'iconImg', 'members', 'locked', 'ssulArchive']; // ssulArchive: 썰 아카이브 꾸미기
const DOC_TABS = ['character', 'world', 'story', 'plot', 'ssul', 'memo'];
const roomRefs = (v) => new Set(JSON.stringify(v || {}).match(/rimg:[\w-]+\/[\w.-]+/g) || []);
const ERR = {
  room_folder_too_big: '폴더 자료가 너무 커요. 사진은 올리기로 넣고, 오래된 항목을 정리해 주세요.',
  room_folder_limit: '작업실 하나에 캐릭터 폴더는 50개까지 만들 수 있어요.',
  room_folder_not_found: '폴더를 찾을 수 없어요. 다른 참여자가 지웠을 수 있어요.',
  room_not_member: '이 작업실에 참여하고 있지 않아요.',
  room_no_edit: '폴더를 만든 사람이나 작업실 주인만 지울 수 있어요.',
  room_post_limit: '이 작업실의 글이 1000개를 넘었어요.',
  room_space: '이 작업실의 글 저장 공간(30MB)이 가득 찼어요.',
  room_post_too_big: '글이 너무 길어요 (한 글 최대 약 500KB).',
  room_folder_locked: '폴더를 만든 사람과 폴더 관리자만 고칠 수 있게 잠긴 폴더예요.',
  room_folder_creator_only: '폴더를 만든 사람만 폴더 관리자를 정할 수 있어요.',
  room_bad_value: '저장하지 못했어요. 썰 아카이브 꾸미기는 사이트 관리자가 서버 설정(SQL)을 마친 뒤에 저장돼요.',
};
const errMsg = (e) => { const m = e?.message || String(e || ''); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; };
const VIS = { public: ['globe', '공개'], private: ['eye-off', '비공개'], password: ['lock', '비밀번호'] };
const textLen = (html) => { const el = document.createElement('div'); el.innerHTML = html; return (el.textContent || '').replace(/\s/g, '').length; };

// ---------------- 폴더 객체 (개인 폴더와 같은 모양: { id, data }) ----------------
function folderObj(roomId, r) {
  const f = { id: r.id, type: 'folder', data: { ...(r.data || {}) }, info: r };
  const pending = new Map();
  let sent = roomRefs(FOLDER_KEYS.map((k) => f.data[k]));
  const send = async () => {
    if (!pending.size) return;
    const batch = [...pending.entries()];
    pending.clear();
    for (const [key, value] of batch) {
      try { await rpc('room_pfolder_set', { p_folder: f.id, p_key: key, p_value: value ?? null }); } catch (e) { toast(errMsg(e), 'error'); return; }
    }
    // 어디에서도 쓰지 않게 된 작업실 사진은 저장소에서 지움
    const now = roomRefs(FOLDER_KEYS.map((k) => f.data[k]));
    const gone = [...sent].filter((x) => !now.has(x));
    sent = now;
    if (gone.length) removeRoomImages(gone).catch(() => { /* 다음에 다시 */ });
  };
  const later = debounce(send, 900);
  f.room = {
    id: roomId,
    href: (tab) => `#/room/${roomId}/f/${f.id}?tab=${tab}`,
    update(patch, { silent = false } = {}) {
      const before = Object.fromEntries(FOLDER_KEYS.map((k) => [k, JSON.stringify(f.data[k] ?? null)]));
      const base = JSON.parse(JSON.stringify(f.data));
      const next = typeof patch === 'function' ? patch(base) || base : { ...f.data, ...patch };
      f.data = { ...f.data, ...Object.fromEntries(FOLDER_KEYS.filter((k) => k in next).map((k) => [k, next[k]])) };
      FOLDER_KEYS.forEach((k) => { if (JSON.stringify(f.data[k] ?? null) !== before[k]) pending.set(k, f.data[k] ?? null); });
      if (!pending.size) return Promise.resolve();
      return silent ? later() : send();
    },
    saveImage: (file, kind) => saveRoomImage(roomId, file, kind),
    flush: send,
  };
  return f;
}

// 폴더 만들기·고치기 창 (개인 캐릭터 폴더와 같은 창)
const folderForm = (roomId, f = null) => newFolderDialog(f, { raw: true, saveIcon: (file) => saveRoomImage(roomId, file, 'icon') });
const pick = (d) => Object.fromEntries(FOLDER_KEYS.filter((k) => k in d).map((k) => [k, d[k]]));

// ---------------- 작업실의 '캐릭터 폴더' 탭: 폴더 목록 ----------------
export async function renderRoomFolders(body, room, ctx) {
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  let list;
  try { list = await rpc('room_pfolders', { p_room: room.id }); } catch (e) { body.innerHTML = emptyState('cloud-off', '폴더를 불러오지 못했어요', errMsg(e)); return; }
  if (!ctx.alive) return;
  const btns = `<button type="button" class="btn primary" data-new>${icon('folder-plus', 18)} 새 폴더</button>
    <button type="button" class="btn ghost" data-imp>${icon('download', 18)} 내 캐릭터 폴더 불러오기</button>`;
  // 개인 캐릭터 폴더 목록과 같은 카드
  const stats = (r) => {
    const c = r.counts || {};
    const n = DOC_TABS.reduce((x, t) => x + (+c[t] || 0), 0);
    const parts = DOC_TABS.map((t) => (c[t] ? `<span title="${TYPES[t].label}">${icon(TYPES[t].icon, 13)} ${c[t]}</span>` : ''));
    if (r.locked) parts.push(`<span title="만든 사람(${esc(r.by)})과 폴더 관리자만 고칠 수 있어요">${icon('lock', 13)} ${esc(r.by)}</span>`);
    if (r.admin && !r.mine) parts.push(`<span title="내가 이 폴더의 관리자예요">${icon('shield-check', 13)} 관리자</span>`);
    return parts.join('') + (n ? '' : '<span class="muted">비어 있음</span>');
  };
  body.innerHTML = `
    <div class="toolbar-row">${btns}</div>
    ${list.length ? `<div class="folder-grid">${list.map((r) => {
    const d = r.data || {};
    return `<a class="folder-card" href="#/room/${esc(room.id)}/f/${esc(r.id)}" style="--c:${esc(d.color || '#ccc')}">
        <div class="fc-emoji">${folderIcon(d)}</div>
        <h3>${esc(d.title || '폴더')}</h3>
        ${membersOf(d).length ? `<div class="fc-pair">${membersHTML(membersOf(d))}</div>` : ''}
        <p>${esc(d.desc || '')}</p>
        <div class="fc-stats">${stats(r)}</div>
      </a>`;
  }).join('')}</div>`
    : emptyState('folder-heart', '아직 캐릭터 폴더가 없어요', '새 폴더를 만들거나, 내 개인 작업실의 캐릭터 폴더를 복사해 불러와 보세요.')}`;
  body.querySelector('[data-new]').onclick = async () => {
    const res = await folderForm(room.id);
    if (!res) return;
    try { const id = await rpc('room_pfolder_create', { p_room: room.id, p_data: pick(res) }); location.hash = `#/room/${room.id}/f/${id}`; } catch (e) { toast(errMsg(e), 'error'); }
  };
  body.querySelector('[data-imp]').onclick = async () => { const id = await importFolderDialog(room.id); if (id) location.hash = `#/room/${room.id}/f/${id}`; };
}

// ---------------- 폴더 화면 ----------------
export function renderRoomFolderPage(root, roomId, fid, q) {
  const ctx = { alive: true, f: null };
  const tab = DOC_TABS.includes(q.get('tab')) ? q.get('tab') : 'character';
  root.innerHTML = '<p class="muted">불러오는 중…</p>';
  (async () => {
    let r;
    try { r = await rpc('room_pfolder_get', { p_folder: fid }); } catch (e) { if (ctx.alive) root.innerHTML = emptyState('folder-x', '폴더를 열 수 없어요', errMsg(e), `<a class="btn primary" href="#/room/${esc(roomId)}">작업실로</a>`); return; }
    if (!ctx.alive) return;
    const f = folderObj(roomId, r);
    ctx.f = f;
    let posts = [];
    const hearts = loadHearts(roomId); // 글 목록과 동시에 받음
    try { posts = await rpc('room_posts', { p_room: roomId, p_folder: fid }); } catch { /* 아래 탭에서 안내 */ }
    f.room.hearts = await hearts;
    if (!ctx.alive) return;
    const draw = () => {
      const d = f.data;
      const cnt = (t) => posts.filter((p) => p.kind === t).length;
      const tabs = DOC_TABS.map((t) => [t, TYPES[t].icon, `${TYPES[t].label} ${cnt(t) || ''}`]);
      const locked = !!d.locked;
      const canEdit = !locked || r.mine || r.admin;
      const mgrs = r.managers || [];
      const mgrText = mgrs.length ? ` · 폴더 관리자 ${mgrs.map((m) => esc(m.nick)).join(', ')}` : '';
      root.innerHTML = `
        <a class="btn ghost sm" href="#/room/${esc(roomId)}">${icon('arrow-left', 16)}<span>작업실</span></a>
        <header class="folder-hero" style="--c:${esc(d.color || '#ccc')};margin-top:10px">
          <div class="fh-emoji">${folderIcon(d)}</div>
          <div class="fh-text">
            <h1>${esc(d.title || '폴더')}</h1>
            ${membersOf(d).length ? `<div class="fh-pair">${membersHTML(membersOf(d))}</div>` : ''}
            ${d.desc ? `<p>${esc(d.desc)}</p>` : ''}
            <p class="small muted">${locked ? `${icon('lock', 13)} 만든 사람(${esc(r.by)})${mgrs.length ? '과 폴더 관리자' : ''}만 고칠 수 있는 폴더예요. 다른 참여자는 읽기만 해요.${mgrText}` : `${icon('users', 13)} 작업실 참여자가 함께 쓰는 폴더 · 만든 사람 ${esc(r.by)}${mgrText}`}</p>
            ${r.admin && !r.mine ? `<p class="small muted">${icon('shield-check', 13)} 내가 이 폴더의 관리자예요. 폴더 안 비공개 글도 보고 고칠 수 있어요.</p>` : ''}
          </div>
          <div class="fh-act">
            ${r.mine ? `<button class="btn ghost sm" id="rf-lock" title="켜면 나만 이 폴더와 안의 글을 고칠 수 있어요">${icon(locked ? 'lock' : 'lock-open', 15)}<span>${locked ? '나만 수정 중' : '나만 수정'}</span></button>` : ''}
            ${r.mine ? `<button class="btn ghost sm" id="rf-mgr" title="폴더 안 비공개 글도 보고 고칠 수 있는 참여자를 정해요">${icon('shield-check', 15)}<span>관리자${mgrs.length ? ` ${mgrs.length}` : ''}</span></button>` : ''}
            ${canEdit ? `<button class="btn ghost sm" id="rf-edit">${icon('pencil', 15)}<span>수정</span></button>` : ''}
            ${r.can_delete ? `<button class="btn ghost sm danger" id="rf-del" aria-label="폴더 삭제">${icon('trash', 15)}</button>` : ''}
          </div>
        </header>
        <div class="tabs">${tabs.map(([k, ic, n]) => `<a class="tab ${tab === k ? 'on' : ''}" href="${f.room.href(k)}">${icon(ic, 16)} ${esc(n)}</a>`).join('')}</div>
        <div id="rf-body"></div>`;
      root.querySelector('#rf-lock')?.addEventListener('click', async () => {
        const next = !locked;
        if (next && !(await confirmBox('이 폴더를 나만 고칠 수 있게 잠글까요? 다른 참여자는 폴더 정보와 안의 글을 읽기만 할 수 있어요. 언제든 다시 풀 수 있어요.', '잠그기'))) return;
        await f.room.update({ locked: next });
        toast(next ? '나만 고칠 수 있게 잠갔어요' : '잠금을 풀었어요. 다시 참여자 모두 함께 고칠 수 있어요', 'ok');
        posts = await rpc('room_posts', { p_room: roomId, p_folder: fid }).catch(() => posts);
        if (ctx.alive) draw();
      });
      root.querySelector('#rf-mgr')?.addEventListener('click', async () => {
        const next = await managersDialog(roomId, r);
        if (!next) return;
        r.managers = next;
        if (ctx.alive) draw();
      });
      root.querySelector('#rf-edit')?.addEventListener('click', async () => {
        const res = await folderForm(roomId, f);
        if (!res) return;
        await f.room.update(pick(res));
        draw();
      });
      root.querySelector('#rf-del')?.addEventListener('click', async () => {
        const n = posts.length;
        if (!(await confirmBox(`'${d.title || '폴더'}' 폴더를 지울까요? 폴더 안의 글${n ? ` ${n}개` : ''}이 참여자 모두에게서 사라지고 되돌릴 수 없어요.`, '폴더 삭제', true))) return;
        try {
          await removeRoomImages([...roomRefs(f.data)]).catch(() => {});
          await rpc('room_pfolder_delete', { p_folder: fid });
          toast('폴더를 지웠어요', 'ok');
          location.hash = `#/room/${roomId}`;
        } catch (e) { toast(errMsg(e), 'error'); }
      });
      const body = root.querySelector('#rf-body');
      return docTab(body, roomId, f, tab, posts, canEdit, async () => { posts = await rpc('room_posts', { p_room: roomId, p_folder: fid }).catch(() => posts); if (ctx.alive) draw(); });
    };
    draw();
  })();
  return { cleanup: () => { ctx.alive = false; ctx.f?.room.flush(); } };
}

// ---------------- 썰 아카이브 꾸미기 (폴더 안 썰) ----------------
export function renderRoomSsulArchive(root, roomId, fid, q) {
  const ctx = { alive: true, f: null, ed: null };
  root.innerHTML = '<p class="muted">불러오는 중…</p>';
  (async () => {
    let r;
    try { r = await rpc('room_pfolder_get', { p_folder: fid }); } catch (e) { if (ctx.alive) root.innerHTML = emptyState('folder-x', '폴더를 열 수 없어요', errMsg(e), `<a class="btn primary" href="#/room/${esc(roomId)}">작업실로</a>`); return; }
    if (!ctx.alive) return;
    const f = folderObj(roomId, r);
    ctx.f = f;
    const canEdit = !f.data.locked || r.mine || r.admin;
    ctx.ed = renderArchiveEditor(root, roomSource(roomId, f, canEdit), { post: q?.get('post') || '' });
  })();
  return { cleanup: () => { ctx.alive = false; ctx.ed?.cleanup(); ctx.f?.room.flush(); } };
}

// 폴더 관리자 정하기 (폴더를 만든 사람만): 관리자는 폴더 안 비공개 글을 보고 고칠 수 있고, 잠긴 폴더도 고칠 수 있음
async function managersDialog(roomId, r) {
  let room;
  try { room = await rpc('room_get', { p_room: roomId }); } catch (e) { toast(errMsg(e), 'error'); return null; }
  const others = (room.members || []).filter((m) => !m.me);
  const on = new Set((r.managers || []).map((m) => m.id));
  const ids = await modal({
    title: '폴더 관리자',
    body: `<div class="form">
      <p class="small muted">관리자로 정한 참여자는 이 폴더 안의 <b>비공개 글</b>을 보고 고칠 수 있어요. '나만 수정'으로 잠가도 함께 고칠 수 있어요. 비밀번호 글은 그대로 비밀번호가 있어야 열려요.</p>
      ${others.length ? others.map((m) => `<label class="radio-card"><input type="checkbox" name="mgr" value="${esc(m.id)}" ${on.has(m.id) ? 'checked' : ''}><span>${icon('user', 16)} <b>${esc(m.nick)}</b>${m.role === 'owner' ? `<small>작업실 주인</small>` : ''}</span></label>`).join('')
        : '<p class="muted">아직 다른 참여자가 없어요. 참여자 탭에서 참여 코드를 나눠 주세요.</p>'}
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '저장', cls: 'primary', icon: 'check', value: (w) => {
        const v = [...w.querySelectorAll('[name="mgr"]:checked')].map((x) => x.value);
        if (v.length > 10) { toast('폴더 관리자는 10명까지 정할 수 있어요', 'error'); return false; }
        return v;
      },
    }],
  });
  if (!ids) return null;
  try {
    const res = await rpc('room_pfolder_managers_set', { p_folder: r.id, p_users: ids });
    toast(res.length ? `폴더 관리자를 ${res.length}명으로 정했어요` : '폴더 관리자를 모두 뺐어요', 'ok');
    return res;
  } catch (e) { toast(errMsg(e), 'error'); return null; }
}

// 캐릭터·세계관·연성·플롯·썰·메모 탭: 폴더 안 작업실 글 목록
function docTab(body, roomId, f, kind, posts, canEdit, reload) {
  bindHearts(body, f.room.hearts);
  const t = TYPES[kind];
  const list = posts.filter((p) => p.kind === kind);
  const btns = canEdit ? `<button type="button" class="btn primary" data-add>${icon('plus', 18)} 이 폴더에 ${esc(t.label)} 추가</button>
    <button type="button" class="btn ghost" data-imp>${icon('download', 18)} 내 글 불러오기</button>` : '';
  // 개인 캐릭터 폴더의 문서 카드와 같은 모양
  const card = (p) => {
    const locked = p.visibility === 'password' && !p.mine;
    return `<a class="card item-card" href="#/room/${esc(roomId)}/${EDITOR_KINDS.includes(kind) ? 'd' : 'p'}/${esc(p.id)}">
      ${p.thumb ? `<div class="thumb" ${bgAttrs(p.thumb)}></div>` : `<div class="thumb ph">${icon(locked ? 'lock' : t.icon, 28)}</div>`}
      <div class="ic-body">
        <div class="ic-top">${VIS[p.visibility] && p.visibility !== 'public' ? `<span class="type-tag">${icon(VIS[p.visibility][0], 13)} ${VIS[p.visibility][1]}</span>` : ''}${p.imported ? `<span class="type-tag" title="개인 작업실에서 복사해 온 글">${icon('download', 13)} 불러옴</span>` : ''}${p.edit_mode === 'members' && p.can_edit ? `<span class="type-tag">${icon('users', 13)} 함께 편집</span>` : ''}</div>
        <h4>${esc(p.title || '제목 없음')}</h4>
        <p>${esc(unent(p.summary))}</p>
        <div class="ic-foot"><span class="muted">${esc(p.author)}${p.mine ? ' (나)' : ''} · ${timeAgo(p.updated_at)}</span>${heartHTML(f.room.hearts, 'post', p.id, { mine: p.mine, locked })}</div>
      </div>
    </a>`;
  };
  if (kind === 'memo') return memoTab(body, roomId, f, list, canEdit, reload);
  // 썰: 썰 백업 아카이브로 보기 / 기존 방식으로 보기
  const mode = kind === 'ssul' ? getViewMode() : '';
  if (mode === 'archive') {
    const src = roomSource(roomId, f, canEdit);
    body.innerHTML = `${viewSwitch('archive')}
      <div class="toolbar-row" style="margin-top:4px">${canEdit ? `<a class="btn primary" href="${src.editorLink('new')}">${icon('plus', 18)} 이 폴더에 썰 추가</a>
        <button type="button" class="btn ghost" data-imp>${icon('download', 18)} 내 글 불러오기</button>
        <a class="btn ghost" href="${src.editorHref}">${icon('palette', 18)} 아카이브 꾸미기</a>` : ''}
        <button type="button" class="btn ghost" data-export>${icon('file-code', 18)} HTML 코드 내보내기</button></div>
      <div id="rf-archive"></div>`;
    bindViewSwitch(body, () => docTab(body, roomId, f, kind, posts, canEdit, reload));
    mountArchive(body.querySelector('#rf-archive'), src);
    body.querySelector('[data-export]').addEventListener('click', () => exportDialog(src));
    body.querySelector('[data-imp]')?.addEventListener('click', async () => { if (await importDialog(roomId, f, kind)) reload(); });
    return;
  }
  body.innerHTML = (mode ? viewSwitch(mode) : '') + (list.length ? `${btns ? `<div class="toolbar-row">${btns}</div>` : ''}<div class="grid">${list.map(card).join('')}</div>`
    : emptyState(t.icon, `이 폴더에 ${t.label}이(가) 없어요`, canEdit ? t.desc : '폴더를 만든 사람만 글을 추가할 수 있어요.', btns));
  if (mode) bindViewSwitch(body, () => docTab(body, roomId, f, kind, posts, canEdit, reload));
  body.querySelector('[data-add]')?.addEventListener('click', async () => {
    try { const id = await rpc('room_post_new', { p_folder: f.id, p_kind: kind }); location.hash = `#/room/${roomId}/${EDITOR_KINDS.includes(kind) ? 'd' : 'p'}/${id}/edit`; } catch (e) { toast(errMsg(e), 'error'); }
  });
  body.querySelector('[data-imp]')?.addEventListener('click', async () => { if (await importDialog(roomId, f, kind)) reload(); });
}

// 서버 요약은 글 HTML에서 태그만 뗀 것이라 &lt; 같은 표기가 남아 있음: 글자로 되돌린 뒤 esc()로 다시 감쌈
// (DOMParser 문서는 화면에 붙지 않아 스크립트가 실행되지 않음)
const unent = (s) => (s && s.includes('&') ? new DOMParser().parseFromString(s, 'text/html').documentElement.textContent : s || '');

// 메모: 개인 캐릭터 폴더의 메모 탭과 같은 포스트잇 모양 (색은 글마다 정해진 색)
const MEMO_COLORS = ['#fff7c2', '#ffe0e6', '#dff5d8', '#dbeeff', '#ece2ff', '#ffe6cc', '#f1f1f1'];
const memoColor = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return MEMO_COLORS[Math.abs(h) % MEMO_COLORS.length]; };
const isTouch = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
function memoTab(body, roomId, f, list, canEdit, reload) {
  const note = (p) => {
    const locked = p.visibility === 'password' && !p.mine;
    const title = p.title || '';
    const sum = unent(p.summary);
    // 빠른 메모는 첫 줄이 제목이라 본문 앞부분과 겹치면 한 번만 보여 줌
    const rest = title && sum.startsWith(title) ? sum.slice(title.length).trim() : sum;
    return `<a class="memo room-memo" style="background:${memoColor(p.id)}" href="#/room/${esc(roomId)}/p/${esc(p.id)}">
      <div class="memo-top">${locked ? icon('lock', 14) : VIS[p.visibility] && p.visibility !== 'public' ? icon(VIS[p.visibility][0], 14) : ''}<span class="muted small">${esc(p.author)}${p.mine ? ' (나)' : ''} · ${timeAgo(p.updated_at)}</span>${heartHTML(f.room.hearts, 'post', p.id, { mine: p.mine, locked })}</div>
      <div class="memo-text">${title ? `${esc(title)}${rest ? '<br>' : ''}` : ''}${esc(rest).replace(/\n/g, '<br>')}${!title && !rest ? '<span class="muted">빈 메모</span>' : ''}</div>
    </a>`;
  };
  body.innerHTML = `${canEdit ? `<div class="memo-quick">
      ${icon('pen-line', 18)}
      <textarea id="rmq" rows="1" placeholder="${isTouch() ? '빠른 메모를 적고 추가를 눌러요' : '빠른 메모: 쓰고 Enter (줄바꿈은 Shift+Enter)'}"></textarea>
      <button type="button" class="btn primary sm" id="rmq-add">${icon('plus', 16)}<span>추가</span></button>
      <button type="button" class="btn ghost sm" data-imp title="내 개인 작업실 메모 불러오기">${icon('download', 16)}<span class="hide-m">내 메모 불러오기</span></button>
    </div>` : ''}
    ${list.length ? `<div class="memo-grid">${list.map(note).join('')}</div>`
    : emptyState('sticky-note', '이 폴더에 메모가 없어요', canEdit ? '위 입력칸에 바로 적어보세요.' : '폴더를 만든 사람만 메모를 추가할 수 있어요.')}`;
  const ta = body.querySelector('#rmq');
  if (ta) {
    let busy = false;
    const add = async () => {
      const v = ta.value.trim(); if (!v || busy) return;
      busy = true;
      try {
        const id = await rpc('room_post_new', { p_folder: f.id, p_kind: 'memo' });
        const title = v.split('\n')[0].slice(0, 60);
        const html = esc(v).replace(/\n/g, '<br>');
        await rpc('room_post_save', { p_room: roomId, p_post: id, p_title: title, p_html: html, p_chars: v.length, p_version: null, p_pw: null, p_force: true });
        toast('메모를 추가했어요', 'ok');
        await reload();
        body.querySelector('#rmq')?.focus();
      } catch (e) { toast(errMsg(e), 'error'); } finally { busy = false; }
    };
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !isTouch()) { e.preventDefault(); add(); } });
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(160, ta.scrollHeight)}px`; });
    body.querySelector('#rmq-add').addEventListener('click', add);
  }
  body.querySelector('[data-imp]')?.addEventListener('click', async () => { if (await importDialog(roomId, f, 'memo')) reload(); });
}

// ---------------- 개인 작업실 글 → 작업실 글 (꾸민 글 형식) ----------------
const IMPORT_TYPES = ['character', 'world', 'story', 'plot', 'ssul', 'memo'];
const head = (t, size = 1.25) => (t ? `<b style="font-size:${size}em">${esc(t)}</b><br>` : '');
const gap = '<br>';
const rich = (html) => { const c = cleanInlineHtml(html || ''); return c ? `${c}<br>` : ''; };

function wikiToRich(it) {
  const d = it.data;
  const R = window.NWR;
  if (!d.nw || !R) return richOrText(d.body, d.text || d.subtitle || '');
  const m = d.nw;
  const out = [];
  const pfOn = m.type === 'profile' && m.profile && m.profile.enabled !== false;
  if (pfOn) {
    if (m.profile.subtitle) out.push(`<i>${esc(R.plainText(m.profile.subtitle))}</i><br>`);
    (m.profile.groups || []).forEach((g) => {
      out.push(head(R.plainText(g.title || ''), 1.1));
      (g.rows || []).forEach((r) => {
        const label = R.plainText(r.label || '').trim();
        const val = cleanInlineHtml(r.value || '');
        if (label || val) out.push(`${label ? `<b>${esc(label)}</b> : ` : ''}${val}<br>`);
      });
      out.push(gap);
    });
  }
  if (typeof m.free === 'string') out.push(rich(m.free));
  const walk = (nodes, depth, prefix) => (nodes || []).forEach((c, i) => {
    const num = `${prefix}${i + 1}.`;
    out.push(gap, head(`${num} ${R.plainText(c.title || '')}`, depth ? 1.1 : 1.25));
    out.push(rich(c.body));
    walk(c.children, depth + 1, num);
  });
  walk(m.chapters, 0, '');
  (m.notices || []).forEach((n) => { const t = R.plainText(n.text || '').trim(); if (t) out.push(gap, `<i>※ ${esc(t)}</i><br>`); });
  return out.join('');
}
function storyToRich(d) {
  const out = [];
  if (d.summary) out.push(`<i>${esc(d.summary).replace(/\n/g, '<br>')}</i><br>`, gap);
  (d.chapters || []).forEach((c, i) => {
    if (!htmlToText(c.html || '').trim() && !c.title) return;
    if (i) out.push(gap);
    out.push(head(c.title || `${i + 1}화`), rich(c.html));
  });
  return out.join('');
}
function plotToRich(d) {
  const out = [];
  if (d.desc) out.push(`${esc(d.desc).replace(/\n/g, '<br>')}<br>`, gap);
  (d.events || []).forEach((e) => {
    const when = [e.when, e.at].filter(Boolean).join(' ');
    out.push(`<b>${e.done ? '✓ ' : '• '}${when ? `[${esc(when)}] ` : ''}${esc(e.title || '사건')}</b><br>`);
    if (e.desc) out.push(`${esc(e.desc).replace(/\n/g, '<br>')}<br>`);
    const meta = [e.place && `장소: ${e.place}`, (e.chars || []).length && `인물: ${e.chars.join(', ')}`].filter(Boolean).join(' · ');
    if (meta) out.push(`<small style="font-size:.8em">${esc(meta)}</small><br>`);
    out.push(gap);
  });
  return out.join('');
}
function ssulToRich(d) {
  const out = [];
  const meta = [d.date, ...(d.tags || []).map((t) => `#${t}`)].filter(Boolean).join(' ');
  if (meta) out.push(`<i>${esc(meta)}</i><br>`, gap);
  (d.toggles || []).forEach((t, i) => {
    if (i) out.push(gap);
    out.push(head(t.title || '(소제목 없음)', 1.1), `${richOrText(t.html, t.body)}<br>`);
  });
  return out.join('');
}
export function itemToRoomPost(it) {
  const d = it.data;
  let html = '';
  if (it.type === 'character' || it.type === 'world') html = wikiToRich(it);
  else if (it.type === 'story') html = storyToRich(d);
  else if (it.type === 'plot') html = plotToRich(d);
  else if (it.type === 'ssul') html = ssulToRich(d);
  else if (it.type === 'memo') html = esc(d.text || '').replace(/\n/g, '<br>');
  html = it.type === 'ssul' ? cleanRichHtml(html) : cleanInlineHtml(html); // 썰은 HTML 로 쓴 모양(표·상자·사진) 그대로
  let title = d.title || '';
  if (!title && (it.type === 'character' || it.type === 'world') && d.nw && window.NWR) title = window.NWR.plainText(d.nw.title || '');
  if (!title && it.type === 'memo') title = (d.text || '').split('\n')[0].slice(0, 40);
  return { kind: it.type, title: (title || '제목 없음').slice(0, 200), html };
}



// 내 사진(oimg) 참조를 작업실 사진으로 복사 (같은 사진은 한 번만)
async function copyRefs(roomId, value, memo = new Map()) {
  if (typeof value === 'string') {
    if (!isRef(value) || value.startsWith('rimg:')) return value;
    if (!memo.has(value)) memo.set(value, copyToRoom(roomId, value).catch(() => ''));
    return memo.get(value);
  }
  if (Array.isArray(value)) { const out = []; for (const v of value) out.push(await copyRefs(roomId, v, memo)); return out; }
  if (value && typeof value === 'object') { const out = {}; for (const [k, v] of Object.entries(value)) out[k] = await copyRefs(roomId, v, memo); return out; }
  return value;
}

// 글들을 폴더에 복사 → 만든 글 수. 글 속 사진은 문서와 함께만 복사되고, 작업실 사진 탭에는 넣지 않음
async function importItems(roomId, folderId, items, { vis, link }, memo) {
  let made = 0;
  let roomName = '';
  if (link) { try { roomName = (await rpc('room_get', { p_room: roomId }))?.name || ''; } catch { /* 이름 없이 */ } }
  for (const it of items) {
    try {
      if (EDITOR_KINDS.includes(it.type)) {
        // 캐릭터·세계관·연성: 문서 데이터를 그대로 복사 (같은 에디터로 열림). 개인 메모·관계 연결은 빼고, 사진은 작업실 공간으로
        const data = await copyRefs(roomId, { ...cleanDocData(it.data), comments: [], relations: [] }, memo);
        const p = itemToRoomPost(it);
        const res = await rpc('room_post_import', { p_folder: folderId, p_kind: it.type, p_title: p.title, p_html: '', p_chars: textLen(p.html), p_visibility: vis, p_data: data });
        // 원본과 연동: 내 문서에 연결 정보를 남김 (나만 알고, 작업실에는 안 보임)
        if (link && res?.id) await linkImported(it, roomId, roomName, res.id, data, memo);
      } else {
        const p = itemToRoomPost(it);
        for (const ref of new Set(p.html.match(/oimg:[\w-]+\/[\w.-]+/g) || [])) p.html = p.html.split(ref).join(await copyRefs(roomId, ref, memo));
        await rpc('room_post_import', { p_folder: folderId, p_kind: p.kind, p_title: p.title, p_html: p.html, p_chars: textLen(p.html), p_visibility: vis, p_data: null });
      }
      made++;
    } catch (e) {
      const m = e?.message || '';
      if (m.includes('too_big')) { toast(`'${it.data.title || '제목 없음'}' 글이 너무 길어서 건너뛰었어요`, 'error'); continue; }
      toast(errMsg(e), 'error');
      break;
    }
  }
  return made;
}

const visOptions = `<span class="lbl">작업실에서 누가 볼 수 있나요?</span>
  <label class="radio-card"><input type="radio" name="ri-vis" value="public" checked><span>${icon('globe', 16)} <b>공개</b><small>작업실 참여자 모두 볼 수 있어요</small></span></label>
  <label class="radio-card"><input type="radio" name="ri-vis" value="private"><span>${icon('eye-off', 16)} <b>비공개</b><small>나와 폴더 관리자만 봐요. 글마다 나중에 공개·비밀번호로 바꿀 수 있어요</small></span></label>`;
const titleOf = (i) => i.data.title || (i.type === 'memo' ? (i.data.text || '').split('\n')[0].slice(0, 40) : '') || '제목 없음';

// 폴더 안 탭에서: 내 글 몇 개를 골라 이 폴더로 복사
export async function importDialog(roomId, f, kind) {
  if (store.locked) { toast('보안 금고가 잠겨 있어요. 먼저 잠금을 풀어 주세요.', 'error'); return 0; }
  const items = IMPORT_TYPES.flatMap((t) => all(t)).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  if (!items.length) { toast('개인 작업실에 불러올 글이 없어요', 'error'); return 0; }
  const picked = new Set();
  let typeF = items.some((i) => i.type === kind) ? kind : 'all';
  let q = '';
  const v = await modal({
    title: '내 글 불러오기',
    wide: true,
    body: `<div class="form">
      <p class="muted small">${icon('copy', 13)} 고른 글의 <b>복사본</b>을 '${esc(f.data.title || '폴더')}' 폴더에 만들어요. 개인 작업실의 원본은 그대로 있고, 작업실에서 고쳐도 원본은 바뀌지 않아요. 다른 참여자에게는 불러온 글만 보여요.</p>
      <div class="toolbar-row"><input class="input" id="ri-q" placeholder="제목으로 찾기" style="flex:1;min-width:140px">
        <div class="seg" id="ri-type"><button type="button" data-t="all" class="${typeF === 'all' ? 'on' : ''}">전체</button>${IMPORT_TYPES.filter((t) => items.some((i) => i.type === t)).map((t) => `<button type="button" data-t="${t}" class="${typeF === t ? 'on' : ''}">${esc(TYPES[t].label)}</button>`).join('')}</div></div>
      <div class="ri-list" id="ri-list"></div>
      ${visOptions}
      <label class="check"><input type="checkbox" id="ri-link"><span>캐릭터·세계관·연성은 <b>원본 문서와 연동</b>하기 (나중에 서로 보내고 가져오거나 자동 연동을 켤 수 있어요)</span></label>
      <p class="muted small">캐릭터·세계관·연성은 원래 에디터 모양 그대로 복사돼요(사진 포함). 플롯·썰·메모는 글 내용만 옮겨져요. 글은 원래 종류 탭으로 들어가요.</p>
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '불러오기', cls: 'primary', icon: 'download',
      value: (w) => {
        if (!picked.size) { toast('불러올 글을 골라 주세요', 'error'); return false; }
        return { vis: w.querySelector('[name="ri-vis"]:checked').value, link: w.querySelector('#ri-link').checked };
      },
    }],
    onOpen: (w) => {
      const list = w.querySelector('#ri-list');
      const draw = () => {
        const shown = items.filter((i) => (typeF === 'all' || i.type === typeF) && (!q || titleOf(i).toLowerCase().includes(q)));
        list.innerHTML = shown.length ? shown.slice(0, 300).map((i) => `<label class="ri-row"><input type="checkbox" value="${esc(i.id)}" ${picked.has(i.id) ? 'checked' : ''}>
            <span class="type-tag">${icon(TYPES[i.type].icon, 13)} ${esc(TYPES[i.type].label)}</span><b>${esc(titleOf(i))}</b></label>`).join('')
          : '<p class="muted pad">해당하는 글이 없어요.</p>';
      };
      list.addEventListener('change', (e) => { const c = e.target.closest('input[type=checkbox]'); if (!c) return; if (c.checked) picked.add(c.value); else picked.delete(c.value); });
      w.querySelector('#ri-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
      w.querySelector('#ri-type').addEventListener('click', (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        typeF = b.dataset.t;
        w.querySelectorAll('#ri-type button').forEach((x) => x.classList.toggle('on', x === b));
        draw();
      });
      draw();
    },
  });
  if (!v) return 0;
  const chosen = items.filter((i) => picked.has(i.id));
  toast(chosen.length > 1 ? `글 ${chosen.length}개를 불러오는 중…` : '불러오는 중…');
  const made = await importItems(roomId, f.id, chosen, v, new Map());
  if (made) toast(`글 ${made}개를 불러왔어요`, 'ok');
  return made;
}

// 작업실 '캐릭터 폴더' 탭에서: 내 캐릭터 폴더 하나를 통째로 복사 → 새 폴더 id
export async function importFolderDialog(roomId) {
  if (store.locked) { toast('보안 금고가 잠겨 있어요. 먼저 잠금을 풀어 주세요.', 'error'); return null; }
  const folders = all('folder');
  if (!folders.length) { toast('개인 작업실에 캐릭터 폴더가 없어요', 'error'); return null; }
  const count = (fo) => inFolder(fo.id).filter((i) => IMPORT_TYPES.includes(i.type)).length;
  const v = await modal({
    title: '내 캐릭터 폴더 불러오기',
    wide: true,
    body: `<div class="form">
      <p class="muted small">${icon('copy', 13)} 고른 폴더의 <b>복사본</b>을 이 작업실에 만들어요. 폴더 이름·멤버·색과 폴더 안의 캐릭터·세계관·연성·플롯·썰·메모가 함께 복사돼요. 개인 폴더의 사진 모음은 복사하지 않고, 문서 안에 쓰인 사진만 문서와 함께 옮겨져요. 개인 작업실의 원본은 그대로예요.</p>
      <div class="ri-list" id="rf-list">${folders.map((fo, i) => `<label class="ri-row"><input type="radio" name="rf-pick" value="${esc(fo.id)}" ${i ? '' : 'checked'}>
        <span class="fpick-ic">${folderIcon(fo.data)}</span><b>${esc(fo.data.title || '폴더')}</b><span class="muted small">글 ${count(fo)}</span></label>`).join('')}</div>
      ${visOptions}
      <label class="check"><input type="checkbox" id="rf-docs" checked><span>폴더 안의 글도 함께 복사하기</span></label>
      <label class="check"><input type="checkbox" id="ri-link"><span>캐릭터·세계관·연성은 <b>원본 문서와 연동</b>하기 (나중에 서로 보내고 가져오거나 자동 연동을 켤 수 있어요)</span></label>
      <p class="muted small">캐릭터·세계관·연성은 원래 모양 그대로 복사되고, 플롯·썰·메모는 글 내용이 옮겨져요. 페어틀·커미션·개인 댓글은 복사되지 않아요. 사진은 작업실 사진 공간(50MB)을 써요.</p>
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '불러오기', cls: 'primary', icon: 'download',
      value: (w) => ({ id: w.querySelector('[name="rf-pick"]:checked')?.value, vis: w.querySelector('[name="ri-vis"]:checked').value, docs: w.querySelector('#rf-docs').checked, link: w.querySelector('#ri-link').checked }),
    }],
  });
  const src = v && folders.find((fo) => fo.id === v.id);
  if (!src) return null;
  toast('폴더를 복사하는 중… 사진이 많으면 조금 걸려요');
  const memo = new Map();
  const d = src.data;
  let data;
  try {
    data = await copyRefs(roomId, {
      title: d.title || '폴더', desc: d.desc || '', color: d.color || '', emoji: d.emoji || '', iconImg: d.iconImg || '',
      members: membersOf(d),
    }, memo); // 폴더 아이콘 사진만 (사진 모음은 복사하지 않음)
  } catch { toast('사진을 복사하지 못했어요', 'error'); return null; }
  let id;
  try { id = await rpc('room_pfolder_create', { p_room: roomId, p_data: data }); } catch (e) { toast(errMsg(e), 'error'); return null; }
  let made = 0;
  if (v.docs) made = await importItems(roomId, id, inFolder(src.id).filter((i) => IMPORT_TYPES.includes(i.type)), v, memo);
  toast(`'${data.title}' 폴더를 불러왔어요${made ? ` (글 ${made}개)` : ''}`, 'ok');
  return id;
}

// ---------------- 작업실 공동 사진 탭 ----------------
// 개인 캐릭터 폴더의 사진 화면(folder-extras.js)을 그대로 쓰고, 저장만 작업실 공동 사진으로

export async function renderRoomPhotos(body, room, ctx) {
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  let r;
  const hearts = loadHearts(room.id); // 사진 목록과 동시에 받음
  try { r = await rpc('room_photos_get', { p_room: room.id }); } catch (e) { body.innerHTML = emptyState('cloud-off', '사진을 불러오지 못했어요', errMsg(e)); return; }
  const H = await hearts;
  if (!ctx.alive) return;
  const f = { id: room.id, type: 'folder', data: { title: room.name, color: room.color, photos: r.photos || [] } };
  let sent = roomRefs(f.data.photos);
  let busy = Promise.resolve();
  const send = () => {
    busy = busy.then(async () => {
      try { await rpc('room_photos_set', { p_room: room.id, p_photos: f.data.photos || [] }); } catch (e) { toast(errMsg(e), 'error'); return; }
      const now = roomRefs(f.data.photos);
      const gone = [...sent].filter((x) => !now.has(x));
      sent = now;
      if (gone.length) removeRoomImages(gone).catch(() => {});
    });
    return busy;
  };
  const later = debounce(send, 900);
  let dirty = false;
  f.room = {
    id: room.id,
    me: room.me, // 새로 올리는 사진에 올린 사람(by)으로 적음
    hearts: H,
    href: (tab) => `#/room/${room.id}?tab=${tab}`,
    update(patch, { silent = false } = {}) {
      const before = JSON.stringify(f.data.photos || []);
      const base = JSON.parse(JSON.stringify(f.data));
      const next = typeof patch === 'function' ? patch(base) || base : { ...f.data, ...patch };
      f.data = { ...f.data, photos: next.photos || [] };
      if (JSON.stringify(f.data.photos) === before) return Promise.resolve();
      dirty = true;
      return silent ? later() : send();
    },
    saveImage: (file, kind) => saveRoomImage(room.id, file, kind),
    flush: () => (dirty ? send() : Promise.resolve()),
  };
  ctx.flush = f.room.flush;
  renderPhotos(body, f, () => renderPhotos(body, f));
}
