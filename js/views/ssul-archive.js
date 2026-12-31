// 썰 백업 아카이브: '썰 백업 아카이브 만들기'(dan0030/ssul)를 O-note 썰 백업에 붙임
// - 개인 작업실 썰 / 공동작업실 폴더의 썰을 그대로 읽어, Carrd 스타일 아카이브 페이지로 보여줌 (기존 썰 데이터는 그대로)
// - 꾸미기 설정(표지·목록·디자인·카테고리)만 따로 저장: 개인은 설정 항목(settings.ssulArchive), 공동작업실은 폴더 data.ssulArchive
// - 썰마다 아카이브용 칸(카테고리·고정·요약)을 더함. 날짜·태그·본문(토글)은 원래 썰 그대로
// - 편집기의 본문은 O-note 글자 꾸밈 도구(richToolsHTML/bindRich)를 그대로 씀
// - 화면 미리보기는 sandbox iframe (스크립트는 되지만 O-note 화면·로그인 정보에는 손댈 수 없음)
import { all, get, create, update, remove, settings, updateSettings } from '../store.js';
import { icon, esc, toast, confirmBox, debounce, download, htmlToText, isRef, emptyState, pickFile, modal } from '../ui.js';
import { richToolsHTML, bindRich, cleanInlineHtml, cleanRichHtml, isBlockHtml } from '../form.js';
import { saveImage, saveRoomImage, inlineData, inlineImages } from '../images.js';
import { rpc } from './room-rpc.js';

// ---------------- 공용 ----------------
const VIEW_KEY = 'onote-ssul-view';
export const getViewMode = () => (localStorage.getItem(VIEW_KEY) === 'classic' ? 'classic' : 'archive');
export const setViewMode = (m) => localStorage.setItem(VIEW_KEY, m === 'classic' ? 'classic' : 'archive');

let loading = null;
export function loadRenderer() {
  if (window.SsulRender) return Promise.resolve(window.SsulRender);
  if (!loading) {
    loading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/ssul/render.js';
      s.onload = () => (window.SsulRender ? res(window.SsulRender) : rej(new Error('load')));
      s.onerror = () => { loading = null; rej(new Error('load')); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sid = () => Math.random().toString(36).slice(2, 9);
const tid = () => crypto.randomUUID().slice(0, 8);
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));
const textLen = (html) => htmlToText(html || '').replace(/\s/g, '').length;
// 같은 글을 여러 번 정리하지 않도록 결과를 기억해 둠 (썰이 많으면 이 정리 작업이 화면을 오래 멈추게 했음)
const MEMO_MAX = 3000;
function memo(fn) {
  const m = new Map();
  return (v) => {
    const k = String(v ?? '');
    let r = m.get(k);
    if (r === undefined) {
      r = fn(k);
      if (m.size >= MEMO_MAX) m.delete(m.keys().next().value);
      m.set(k, r);
    }
    return r;
  };
}
const clean = memo(cleanRichHtml);
// 정리된 꾸민 글(cleanRichHtml 결과) → 글자만. DOMPurify를 다시 돌리지 않아 빠름
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': "'" };
const cleanText = memo((h) => h.replace(/<br\s*\/?>|<\/(?:p|div|h[1-6]|li|tr|td|th|blockquote|dt|dd|summary|figcaption)>|<[uo]l\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m, k) => ENT[k]));
const fileBase = (s) => (s || 'ssul-archive').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'ssul-archive';

// O-note 꾸민 글(줄바꿈 = <br>) → 아카이브 문단 (빈 줄 = 문단 나눔)
function paras(html) {
  return String(html || '').split(/(?:<br\s*\/?>\s*){2,}/i).map((s) => s.trim()).filter(Boolean).map((s) => `<p>${s}</p>`).join('');
}
// 아카이브 간단 서식(**굵게** 등) → O-note 꾸민 글 (예전 아카이브 백업·여러 개 붙여넣기)
export function markupToHtml(text) {
  const R = window.SsulRender;
  if (!text || !R) return esc(text || '').replace(/\r?\n/g, '<br>');
  const h = R.rich(text)
    .replace(/<img [^>]*src="([^"]*)"[^>]*>/g, (m, u) => `<a href="${u}">[이미지]</a>`)
    .replace(/<span class="ss-muted">/g, '<span style="color:#9a9a9a">')
    .replace(/<hr>/g, '<br>───<br><br>')
    .replace(/<\/(p|blockquote)>/g, '$&<br><br>');
  return cleanInlineHtml(h).replace(/(?:<br>\s*){3,}/g, '<br><br>');
}

// 썰(부분 = 토글) → 아카이브 본문
// HTML 로 직접 쓴 글(블록이 있는 글)은 문단으로 쪼개지 않고 쓴 모양 그대로
const parasOf = memo((h) => { const c = clean(h); return isBlockHtml(c) ? `<div class="ss-html">${c}</div>` : paras(c); });
const partsHtml = (parts) => (parts || []).map((t) => `${t.title ? `<h4 class="ss-sub">${esc(t.title)}</h4>` : ''}${parasOf(t.html || '')}`).join('');
const partsText = (parts) => (parts || []).map((t) => `${t.title || ''} ${cleanText(clean(t.html || ''))}`).join(' ').replace(/\s+/g, ' ').trim();

// ---------------- 꾸미기 설정 ----------------
function defaultConfig(title) {
  const name = title || '썰 백업';
  return {
    site: {
      rid: sid(), title: `${name} 아카이브`,
      introHtml: `<b>${esc(name)}</b><br>풀어둔 썰들을 모아두는 곳이에요.<br><br>아래를 누르면 썰 목록이 열려요. 오른쪽 위 돋보기로 검색할 수 있어요.`,
      image: '', imageHint: '', entryText: '썰 목록 보기',
      defaultView: 'card', defaultSort: 'new', perPage: 10, searchPlaceholder: '제목, 내용, #태그로 검색', showTagCloud: true, showEmptyCategories: false,
      list: { title: '썰 목록', html: '' }, search: { title: '썰 검색', html: '' },
    },
    theme: {},
    categories: [],
  };
}
export function normConfig(raw, title) {
  const R = window.SsulRender;
  const def = defaultConfig(title);
  const r = raw && typeof raw === 'object' ? clone(raw) : {};
  const s = { ...def.site, ...(r.site || {}) };
  s.list = { ...def.site.list, ...((r.site || {}).list || {}) };
  s.search = { ...def.site.search, ...((r.site || {}).search || {}) };
  // 예전 아카이브(간단 서식) 글은 O-note 꾸민 글로 옮김
  if (s.introHtml == null || (r.site && r.site.intro != null && r.site.introHtml == null)) s.introHtml = markupToHtml(s.intro || '');
  ['list', 'search'].forEach((k) => { if (!s[k].html && s[k].content) s[k].html = markupToHtml(s[k].content); delete s[k].content; });
  delete s.intro; delete s.menu; delete s.footer;
  if (!s.rid) s.rid = sid();
  const theme = { ...(R ? R.DEFAULT_THEME : {}), ...(r.theme || {}) };
  if (theme.imagePosition === 'none') theme.imagePosition = 'right';
  const categories = (Array.isArray(r.categories) ? r.categories : []).filter((c) => c && c.id).map((c) => ({ id: String(c.id), name: String(c.name || '') }));
  return { site: s, theme, categories };
}

// 저장소 사진 참조(oimg:/rimg:) → 화면·내보내기에 넣을 data URL
const imgMemo = new Map();
const resolveImg = (v) => {
  if (!isRef(v)) return Promise.resolve(v || '');
  if (!imgMemo.has(v)) imgMemo.set(v, inlineData(v).catch(() => ''));
  return imgMemo.get(v);
};

// 렌더러에 넘길 데이터 (모든 HTML은 여기서 O-note 규칙으로 다시 정리)
async function buildData(cfg, posts) {
  const site = { ...cfg.site };
  const [image, bgImage] = await Promise.all([resolveImg(cfg.site.image), resolveImg(cfg.theme.bgImage)]);
  site.image = image;
  site.introHtml = parasOf(cfg.site.introHtml || '');
  site.list = { title: cfg.site.list?.title || '', html: parasOf(cfg.site.list?.html || '') };
  site.search = { title: cfg.site.search?.title || '', html: parasOf(cfg.site.search?.html || '') };
  const theme = { ...cfg.theme, bgImage, customFontCss: String(cfg.theme.customFontCss || '').replace(/</g, '') };
  return {
    site, theme, categories: cfg.categories,
    posts: await Promise.all(posts.map(async (p) => ({ id: p.id, title: p.title || '', date: p.date || '', tags: p.tags || [], category: p.category || '', pinned: !!p.pinned, summary: p.summary || '', html: await inlineImages(partsHtml(p.parts)), text: partsText(p.parts) }))),
  };
}

// ---------------- 자료 출처: 개인 작업실 ----------------
const dateOf = (it) => it.data.date || (it.created_at || '').slice(0, 10);
const itemToPost = (it) => {
  const d = it.data;
  return {
    id: it.id, title: d.title || '', date: dateOf(it), tags: d.tags || [], category: d.category || '', pinned: !!d.pinned, summary: d.summary || '',
    parts: (d.toggles || []).map((t) => ({ id: t.id || tid(), title: t.title || '', html: t.html != null ? clean(t.html) : esc(t.body || '').replace(/\r?\n/g, '<br>') })),
    canEdit: true,
  };
};
const postToData = (p, old = []) => ({
  title: p.title || '', date: p.date || '', tags: p.tags || [], category: p.category || '', pinned: !!p.pinned, summary: p.summary || '',
  toggles: (p.parts || []).map((t) => {
    const o = old.find((x) => x.id === t.id);
    const html = cleanRichHtml(t.html || '');
    return { id: t.id, title: t.title || '', html, body: (isBlockHtml(html) ? cleanText(html) : htmlToText(html)).replace(/\n{3,}/g, '\n\n').trim(), open: o ? o.open !== false : true };
  }),
});

export function personalSource(folderId = '') {
  const folder = folderId ? get(folderId) : null;
  const q = folderId ? `?f=${encodeURIComponent(folderId)}` : '';
  return {
    key: 'me', toggles: true, canEdit: true,
    name: folder?.data.title || '',
    getConfig: () => settings().data.ssulArchive,
    saveConfig: (cfg) => { updateSettings((d) => { d.ssulArchive = cfg; }); },
    listPosts: async () => all('ssul').filter((i) => !folderId || (i.data.folders || []).includes(folderId)).map(itemToPost),
    createPost: async (p) => create('ssul', { ...postToData(p), folders: folderId ? [folderId] : [] }).id,
    savePost: async (p) => { update(p.id, (d) => ({ ...d, ...postToData(p, d.toggles || []) }), { silent: true }); },
    deletePost: async (id) => { remove(id); },
    viewHref: (id) => `#/ssul/${id}`,
    editHref: (id) => `#/ssul/${id}/edit`,
    listHref: `#/ssul${q}`,
    editorHref: `#/ssul/archive/edit${q}`,
    editorLink: (post) => { const u = new URLSearchParams(); if (folderId) u.set('f', folderId); if (post) u.set('post', post); const t = u.toString(); return `#/ssul/archive/edit${t ? `?${t}` : ''}`; },
    saveImage: (file) => saveImage(file, 'content'),
  };
}

// ---------------- 자료 출처: 공동작업실 캐릭터 폴더 ----------------
const ROOM_ERR = {
  room_conflict: '다른 참여자가 먼저 고쳤어요. 최신 내용을 다시 불러올게요.',
  room_no_edit: '이 썰을 고칠 권한이 없어요.',
  room_folder_locked: '폴더를 만든 사람과 폴더 관리자만 고칠 수 있게 잠긴 폴더예요.',
  room_post_too_big: '글이 너무 길어요 (한 글 최대 약 500KB).',
  room_space: '이 작업실의 글 저장 공간(30MB)이 가득 찼어요.',
  room_post_limit: '이 작업실의 글이 1000개를 넘었어요.',
  room_not_member: '이 작업실에 참여하고 있지 않아요.',
  room_post_not_found: '썰을 찾을 수 없어요. 다른 참여자가 지웠을 수 있어요.',
};
export const roomErr = (e) => { const m = e?.message || String(e || ''); const k = Object.keys(ROOM_ERR).find((x) => m.includes(x)); return k ? ROOM_ERR[k] : '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; };

const roomToPost = (g) => {
  const d = g.data && typeof g.data === 'object' ? g.data : {};
  return {
    id: g.id, title: g.title || '', date: d.date || (g.created_at || '').slice(0, 10), tags: Array.isArray(d.tags) ? d.tags : [],
    category: d.category || '', pinned: !!d.pinned, summary: d.summary || '',
    parts: [{ id: 'body', title: '', html: clean(g.html || '') }],
    canEdit: !!g.can_edit, mine: !!g.mine, version: g.version, data: d,
  };
};
async function pool(list, n, fn) {
  const q = [...list];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}

/** folder: { id, data, room: { update(patch, {silent}) } } (room-folder.js 의 폴더 객체) */
export function roomSource(roomId, folder, canEdit) {
  const base = `#/room/${roomId}/f/${folder.id}`;
  const known = new Map(); // id → 마지막으로 받은 글 (버전 확인용)
  const fetchAll = async () => {
    // 목록과 썰 본문을 동시에 받음 (예전엔 하나 끝나고 다음 하나를 받아서 두 배로 기다렸음)
    const bodies = rpc('room_ssul_posts', { p_folder: folder.id }).then((v) => ({ v }), (e) => ({ e }));
    const list = (await rpc('room_posts', { p_room: roomId, p_folder: folder.id })).filter((p) => p.kind === 'ssul');
    let got;
    try { const r = await bodies; if (r.e) throw r.e; got = r.v; } catch (e) {
      // 서버 설정(SQL) 전: 글을 하나씩 받음
      if (!/room_ssul_posts|PGRST202|function/i.test(`${e?.message} ${e?.code}`)) throw e;
      got = [];
      await pool(list.filter((p) => p.visibility !== 'password' || p.mine), 5, async (p) => {
        try { const g = await rpc('room_post_get', { p_post: p.id, p_pw: null }); if (!g.locked) got.push(g); } catch { /* 못 보는 글 */ }
      });
    }
    const order = new Map(list.map((p, i) => [p.id, i]));
    got.sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
    const posts = got.map(roomToPost);
    posts.forEach((p) => known.set(p.id, clone(p))); // 서버에 있는 모양 (화면에서 고치는 글과 따로)
    posts.hidden = Math.max(0, list.length - posts.length);
    return posts;
  };
  const save = async (p) => {
    const k = known.get(p.id);
    if (!k) throw new Error('room_post_not_found');
    const html = cleanRichHtml(p.parts?.[0]?.html || '');
    let v = k.version;
    if (html !== k.parts[0].html || p.title !== k.title) {
      const r = await rpc('room_post_save', { p_room: roomId, p_post: p.id, p_title: p.title || '', p_html: html, p_chars: textLen(html), p_version: v, p_pw: null, p_force: false });
      if (r?.error) throw new Error('room_no_edit');
      v = r.version;
      k.parts = [{ id: 'body', title: '', html }]; k.title = p.title || '';
    }
    const meta = { ...(k.data || {}), date: p.date || '', tags: p.tags || [], category: p.category || '', pinned: !!p.pinned, summary: p.summary || '' };
    if (JSON.stringify(meta) !== JSON.stringify(k.data || {})) {
      const r = await rpc('room_post_save_data', { p_post: p.id, p_title: p.title || '', p_data: meta, p_chars: textLen(html), p_version: v, p_pw: null, p_force: false });
      if (r?.error) throw new Error('room_no_edit');
      v = r.version; k.data = meta;
    }
    k.version = v;
  };
  return {
    key: `room:${folder.id}`, toggles: false, canEdit, room: true, roomId,
    name: folder.data.title || '',
    getConfig: () => folder.data.ssulArchive,
    saveConfig: (cfg) => folder.room.update({ ssulArchive: cfg }, { silent: true }),
    listPosts: fetchAll,
    createPost: async (p) => {
      const id = await rpc('room_post_new', { p_folder: folder.id, p_kind: 'ssul' });
      const g = await rpc('room_post_get', { p_post: id, p_pw: null });
      known.set(id, clone(roomToPost(g)));
      await save({ ...p, id });
      return id;
    },
    savePost: save,
    deletePost: async (id) => { await rpc('room_post_delete', { p_post: id }); known.delete(id); },
    viewHref: (id) => `#/room/${roomId}/p/${id}`,
    editHref: (id) => `#/room/${roomId}/p/${id}/edit`,
    listHref: `${base}?tab=ssul`,
    hearts: folder.room.hearts || null, // 폴더 화면에서만 (꾸미기 화면에는 없음)
    editorHref: `${base}/ssul-archive/edit`,
    editorLink: (post) => `${base}/ssul-archive/edit${post ? `?post=${encodeURIComponent(post)}` : ''}`,
    saveImage: (file) => saveRoomImage(roomId, file, 'content'),
  };
}

// ---------------- 보기: 아카이브 화면 (iframe) ----------------
// 미리보기 틀(vendor/ssul/frame.html)은 sandbox iframe: 스크립트는 돌지만 O-note 화면·로그인 정보에는 접근 못 함
// 틀이 준비되면('ready') 데이터를 보내 그리게 하고, 높이('h')·스크롤('s')·편집 버튼('edit')을 받아 처리
const frames = new Map(); // iframe → { ready, payload, auto, onEdit, onScroll }
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || typeof m !== 'object' || !m.ssulArchive) return;
    for (const [f, h] of frames) {
      if (!f.isConnected) { if (h.seen) frames.delete(f); continue; }
      h.seen = true;
      if (f.contentWindow !== e.source) continue;
      if (m.ssulArchive === 'ready') { h.ready = true; if (h.payload) f.contentWindow.postMessage(h.payload, '*'); }
      if (m.ssulArchive === 'h') { if (h.auto) f.style.height = `${Math.max(240, Math.min(+m.h || 0, 30000))}px`; if (h.onHeight) h.onHeight(); }
      if (m.ssulArchive === 'edit' && m.id && h.onEdit) h.onEdit(String(m.id));
      if (m.ssulArchive === 'heart' && m.id && h.onHeart) h.onHeart(String(m.id));
      if (m.ssulArchive === 's' && h.onScroll) h.onScroll(+m.y || 0);
    }
  });
}
function makeFrame(handlers) {
  listen();
  const f = document.createElement('iframe');
  f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  f.setAttribute('title', '썰 아카이브');
  f.src = 'vendor/ssul/frame.html';
  frames.set(f, { ...handlers, ready: false, payload: null });
  return f;
}
// 틀에 그릴 내용 보내기 (아직 준비 전이면 준비되는 대로)
function frameRender(f, key, data, opts) {
  const h = frames.get(f); if (!h) return;
  h.payload = { ssulFrame: 'render', key, data, opts };
  if (h.ready) f.contentWindow.postMessage(h.payload, '*');
}

/** 썰 목록 화면 안에 아카이브를 그림
 * 빠르게 보이도록: 미리보기 틀(iframe)은 바로 만들어 읽기 시작하고, 그동안 렌더러·썰을 동시에 불러옴.
 * 틀이 다 그릴 때까지는 '그리는 중' 표시를 덮어 두어 빈 화면이나 높이가 튀는 모습이 보이지 않게 함 */
export async function mountArchive(box, src) {
  box.innerHTML = '';
  let posts = [];
  const H = src.hearts?.ready ? src.hearts : null;
  // 틀 안의 썰마다 보여 줄 하트 (공동작업실만)
  const heartsOf = (list) => (H ? Object.fromEntries(list.map((p) => { const h = H.get('post', p.id); return [p.id, { n: h.n, me: h.me, names: h.names || [], mine: !!p.mine }]; })) : null);
  const wrap = document.createElement('div');
  wrap.className = 'sa-view is-loading';
  const f = makeFrame({
    auto: true,
    onHeight: () => wrap.classList.remove('is-loading'),
    onEdit: (id) => { const p = posts.find((x) => x.id === id); location.hash = p && p.canEdit === false ? src.viewHref(id) : src.editorLink(id); },
    onHeart: (id) => { const p = posts.find((x) => x.id === id); if (H && p && !p.mine) H.toggle('post', id, { onChange: () => f.contentWindow?.postMessage({ ssulFrame: 'hearts', hearts: heartsOf([p]) }, '*') }); },
  });
  f.className = 'sa-view-frame';
  wrap.appendChild(f);
  wrap.insertAdjacentHTML('beforeend', `<p class="muted sa-view-wait">${icon('loader', 16, 'spin')} 아카이브를 그리는 중…</p>`);
  box.appendChild(wrap);
  try { [, posts] = await Promise.all([loadRenderer(), src.listPosts()]); } catch (e) {
    frames.delete(f);
    if (box.isConnected) box.innerHTML = emptyState('cloud-off', '아카이브를 불러오지 못했어요', src.room ? roomErr(e) : '잠시 후 다시 시도해 주세요.');
    return;
  }
  if (!box.isConnected) return;
  const cfg = normConfig(src.getConfig(), src.name);
  const data = await buildData(cfg, posts);
  if (!box.isConnected) return;
  frameRender(f, src.key, data, { rid: cfg.site.rid, start: '', pad: '36px 12px 44px', edit: '✎ 편집', fit: true, hearts: heartsOf(posts) });
  if (posts.hidden) box.insertAdjacentHTML('beforeend', `<p class="muted small sa-note">${icon('lock', 13)} 비밀번호 글이나 볼 수 없는 썰 ${posts.hidden}편은 아카이브에 나오지 않아요.</p>`);
}

/** '아카이브로 보기 / 기존 방식으로 보기' 전환 버튼 */
export function viewSwitch(mode) {
  return `<div class="seg sa-switch" role="group" aria-label="썰 백업 보기 방식">
    <button type="button" data-ssv="archive" class="${mode === 'archive' ? 'on' : ''}">${icon('layout-template', 15)} 아카이브로 보기</button>
    <button type="button" data-ssv="classic" class="${mode === 'classic' ? 'on' : ''}">${icon('list', 15)} 기존 방식으로 보기</button>
  </div>`;
}
export function bindViewSwitch(root, redraw) {
  root.querySelectorAll('[data-ssv]').forEach((b) => b.addEventListener('click', () => { setViewMode(b.dataset.ssv); redraw(); }));
}

// ---------------- 편집기 ----------------
const PER_PAGE = [[4, '4편'], [6, '6편'], [8, '8편'], [10, '10편'], [12, '12편'], [16, '16편'], [20, '20편'], [30, '30편'], [50, '50편'], [0, '페이지 나누지 않기']];

/** 아카이브 편집 화면: 왼쪽 탭(표지·목록·썰·카테고리·디자인·내보내기) + 오른쪽 미리보기 */
export function renderArchiveEditor(view, src, opts = {}) {
  const root = document.createElement('div');
  root.className = 'sa-editor';
  view.replaceChildren(root);
  const st = { alive: true, R: null, cfg: null, posts: [], tab: 'cover', postId: null, bulk: false, query: '', cat: '*', preview: '', device: 'desktop', embed: true, keep: false, dirtyPost: null };
  if (!src.canEdit) {
    root.innerHTML = emptyState('lock', '아카이브를 꾸밀 수 없어요', '이 폴더는 만든 사람과 폴더 관리자만 고칠 수 있어요.', `<a class="btn primary" href="${src.listHref}">썰 백업으로</a>`);
    return null;
  }
  root.innerHTML = `<p class="muted">${icon('loader', 16, 'spin')} 불러오는 중…</p>`;

  const getPath = (path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), st.cfg);
  const setPath = (path, v) => { const ks = path.split('.'); let o = st.cfg; ks.slice(0, -1).forEach((k) => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }); o[ks[ks.length - 1]] = v; };
  const setState = (t) => { const s = root.querySelector('#sa-state'); if (s) s.textContent = t; };
  const saveCfg = debounce(async () => { try { await src.saveConfig(clone(st.cfg)); setState('자동 저장됨'); } catch { setState('저장 못 함'); } }, 700);
  const cfgChanged = () => { setState('저장 중…'); saveCfg(); schedulePreview(); };
  const cur = () => st.posts.find((p) => p.id === st.postId) || null;

  // ----- 썰 저장 -----
  const flushPost = async () => {
    const p = st.dirtyPost; if (!p) return;
    st.dirtyPost = null;
    try { await src.savePost(p); setState('자동 저장됨'); } catch (e) {
      setState('저장 못 함');
      toast(src.room ? roomErr(e) : '저장하지 못했어요', 'error');
      if (String(e?.message).includes('room_conflict')) await reloadPosts();
    }
  };
  const savePostLater = debounce(flushPost, 1000);
  const postChanged = (p) => { st.dirtyPost = p; setState('저장 중…'); savePostLater(); schedulePreview(); };
  const reloadPosts = async () => { try { st.posts = await src.listPosts(); } catch (e) { toast(src.room ? roomErr(e) : '썰을 불러오지 못했어요', 'error'); } if (st.alive) { renderPanel(); renderPreview(); } };

  // ----- 입력 칸 -----
  const lbl = (t, hint = '') => (t ? `<label class="lbl">${t}${hint ? ` <span class="muted small">(${hint})</span>` : ''}</label>` : '');
  const text = (t, path, o = {}) => `<div class="sa-f">${lbl(t)}<input class="input" type="${o.type || 'text'}" data-bind="${path}" ${o.type === 'number' ? 'data-kind="num"' : ''} value="${esc(getPath(path) ?? '')}" placeholder="${esc(o.ph || '')}">${o.hint ? `<p class="sa-hint">${o.hint}</p>` : ''}</div>`;
  const richF = (t, path, o = {}) => `<div class="sa-f">${lbl(t)}<div class="rich">${richToolsHTML()}<div class="input rich-area" contenteditable="true" role="textbox" aria-multiline="true" data-rbind="${path}" data-ph="${esc(o.ph || '글자를 골라 위 버튼으로 꾸밀 수 있어요.')}" style="min-height:${o.rows || 4}em">${cleanInlineHtml(getPath(path) || '')}</div></div>${o.hint ? `<p class="sa-hint">${o.hint}</p>` : ''}</div>`;
  const select = (t, path, opts, o = {}) => `<div class="sa-f">${lbl(t)}<select class="input" data-bind="${path}" ${o.num ? 'data-kind="num"' : ''}>${opts.map(([v, n]) => `<option value="${esc(v)}" ${String(getPath(path)) === String(v) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${o.hint ? `<p class="sa-hint">${o.hint}</p>` : ''}</div>`;
  const check = (t, path, notFalse = false) => `<label class="check"><input type="checkbox" data-bind="${path}" data-kind="${notFalse ? 'notfalse' : 'bool'}" ${(notFalse ? getPath(path) !== false : getPath(path)) ? 'checked' : ''}><span>${t}</span></label>`;
  const range = (t, path, min, max, step, unit) => `<div class="sa-f">${lbl(t, unit)}<div class="sa-range"><input type="range" min="${min}" max="${max}" step="${step}" data-bind="${path}" data-kind="num" value="${esc(getPath(path))}"><input class="input sm" type="number" min="${min}" max="${max}" step="${step}" data-bind="${path}" data-kind="num" value="${esc(getPath(path))}"></div></div>`;
  const hex6 = (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? `#${v.slice(1).split('').map((c) => c + c).join('')}` : '#000000');
  const colorF = (t, path) => `<div class="sa-f">${lbl(t)}<div class="sa-color"><input type="color" data-bind="${path}" value="${hex6(getPath(path) || '')}" aria-label="${esc(t)}"><input class="input sm" data-bind="${path}" value="${esc(getPath(path) || '')}"></div></div>`;
  const fontF = (t, path) => {
    const v = getPath(path) || '';
    const inList = st.R.FONTS.some((f) => f.name === v);
    return `<div class="sa-f">${lbl(t)}<select class="input" data-font="${path}">${st.R.FONTS.map((f) => `<option value="${esc(f.name)}" ${f.name === v ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}<option value="__custom" ${!inList ? 'selected' : ''}>직접 입력…</option></select>
      ${!inList ? `<input class="input" style="margin-top:6px" data-bind="${path}" value="${esc(v)}" placeholder="글꼴 이름 (예: KyoboHandwriting2019)">` : ''}</div>`;
  };
  const imgF = (t, path, hint) => {
    const v = getPath(path) || '';
    return `<div class="sa-f">${lbl(t)}<div class="img-field"><input class="input" data-bind="${path}" value="${esc(isRef(v) ? '' : v)}" placeholder="${isRef(v) ? '올린 사진을 쓰는 중' : 'https:// 이미지 주소'}">
      <button type="button" class="btn ghost sm" data-img-up="${path}">${icon('upload', 15)}<span>파일</span></button>
      ${v ? `<button type="button" class="btn ghost sm danger" data-img-del="${path}" aria-label="이미지 지우기">${icon('x', 15)}</button>` : ''}</div>${hint ? `<p class="sa-hint">${hint}</p>` : ''}</div>`;
  };
  const group = (title, body, right = '') => `<section class="sa-group"><h3><span>${title}</span>${right}</h3>${body}</section>`;

  // ----- 탭 -----
  const tabCover = () => group('소개 글', richF('', 'site.introHtml', { rows: 6, hint: '표지 카드 맨 위에 보이는 글이에요. O-note 에디터와 똑같이 꾸밀 수 있어요.' }))
    + group('이미지', `${imgF('표지 이미지', 'site.image', '누르면 썰 목록이 열리는 이미지예요. 비워두면 소개 글 아래에 글자 링크가 대신 나와요.')}
      <div class="sa-grid2">${select('이미지 위치', 'theme.imagePosition', [['right', '오른쪽'], ['left', '왼쪽'], ['top', '위쪽']])}${text('이미지 너비(px)', 'theme.imageSize', { type: 'number' })}</div>
      ${range('마우스를 올렸을 때 크기', 'theme.imageHoverScale', 0.8, 1.25, 0.01, '1보다 크면 확대, 작으면 축소')}
      ${range('이미지 모서리 둥글기', 'theme.imageRound', 0, 50, 1, '%, 50이면 원형')}
      <div class="sa-grid2">${text('이미지 아래 작은 문구', 'site.imageHint', { ph: '예: click!' })}${text('목록 열기 문구', 'site.entryText', { ph: '썰 목록 보기' })}</div>`)
    + group('기타', text('페이지 제목 (내보낸 파일의 브라우저 탭)', 'site.title'));

  const tabList = () => group('썰 목록', `<p class="sa-hint">표지 이미지를 누르면 펼쳐지는 목록이에요.</p>
      ${text('제목', 'site.list.title', { ph: '비우면 제목 없음' })}
      ${richF('위쪽 안내 문구 (선택)', 'site.list.html', { rows: 3 })}
      <div class="sa-grid2">${select('기본 보기', 'site.defaultView', [['card', '카드형'], ['list', '리스트형']])}${select('기본 정렬', 'site.defaultSort', [['new', '최신순'], ['old', '오래된순'], ['title', '제목순']])}</div>
      ${select('한 페이지에 보일 썰 수', 'site.perPage', PER_PAGE, { num: true, hint: '썰이 이보다 많으면 아래에 페이지 번호가 생겨요. 검색 결과에도 똑같이 적용돼요.' })}
      ${check('썰이 없는 카테고리도 표시', 'site.showEmptyCategories')}`)
    + group('검색', `<p class="sa-hint">카드 오른쪽 위 돋보기를 누르면 열려요.</p>
      ${text('제목', 'site.search.title', { ph: '비우면 제목 없음' })}
      ${richF('위쪽 안내 문구 (선택)', 'site.search.html', { rows: 3 })}
      ${text('검색창 안내 문구', 'site.searchPlaceholder')}
      ${check('태그 모아보기 표시', 'site.showTagCloud', true)}`);

  const catOpts = (withAll) => [...(withAll ? [['*', '전체 카테고리']] : []), ...st.cfg.categories.map((c) => [c.id, c.name || '(이름 없음)']), ['', '미분류']];
  const catName = (id) => st.cfg.categories.find((c) => c.id === id)?.name || '미분류';
  const tabPosts = () => {
    if (st.bulk) return bulkForm();
    const p = cur();
    if (p) return postForm(p);
    const q = st.query.toLowerCase();
    const known = new Set(st.cfg.categories.map((c) => c.id));
    const list = st.posts.filter((x) => {
      const c = known.has(x.category) ? x.category : '';
      return (st.cat === '*' || c === st.cat) && (!q || `${x.title} ${partsText(x.parts)} ${(x.tags || []).join(' ')}`.toLowerCase().includes(q));
    }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return `<div class="toolbar-row" style="margin-top:0"><button type="button" class="btn primary sm" data-act="add">${icon('plus', 15)}<span>새 썰</span></button>
        <button type="button" class="btn ghost sm" data-act="bulk">${icon('files', 15)}<span>여러 개 한번에</span></button></div>
      <div class="row-inline"><input class="input sm" type="search" id="sa-q" placeholder="썰 찾기" value="${esc(st.query)}"><select class="input sm" id="sa-cat" style="max-width:46%">${catOpts(true).map(([v, n]) => `<option value="${esc(v)}" ${v === st.cat ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
      <p class="sa-hint" style="margin:8px 0">총 ${st.posts.length}편${list.length !== st.posts.length ? ` · ${list.length}편 표시 중` : ''} · 기존 썰 백업의 썰과 같은 썰이에요.</p>
      ${list.length ? `<div class="sa-items">${list.map((x) => `<div class="sa-item" data-open-post="${esc(x.id)}" tabindex="0">
          <div class="sa-item-main"><div class="t">${x.pinned ? '★ ' : ''}${x.canEdit === false ? `${icon('lock', 12)} ` : ''}${esc(x.title || '(제목 없음)')}</div>
          <div class="s"><span class="chip">${esc(catName(known.has(x.category) ? x.category : ''))}</span> ${esc(x.date || '')} ${esc((x.tags || []).map((t) => `#${t}`).join(' '))}</div></div>
          ${x.canEdit === false ? '' : `<button type="button" class="icon-btn sm danger" data-del-post="${esc(x.id)}" title="삭제" aria-label="삭제">${icon('trash', 15)}</button>`}
        </div>`).join('')}</div>`
    : `<p class="muted sa-empty">${st.posts.length ? '조건에 맞는 썰이 없어요.' : '아직 썰이 없어요. "새 썰"을 눌러 시작해 보세요!'}</p>`}`;
  };
  const partBox = (t, i, n) => `<div class="sa-part" data-part="${esc(t.id)}">
      ${src.toggles ? `<div class="sa-part-head"><input class="input sm sa-part-t" value="${esc(t.title || '')}" placeholder="소제목 (선택, 예: 1. 첫 만남)" maxlength="120" aria-label="소제목">
        <button type="button" class="icon-btn sm" data-part-up ${i === 0 ? 'disabled' : ''} title="위로" aria-label="위로">${icon('arrow-up', 15)}</button>
        <button type="button" class="icon-btn sm" data-part-down ${i === n - 1 ? 'disabled' : ''} title="아래로" aria-label="아래로">${icon('arrow-down', 15)}</button>
        <button type="button" class="icon-btn sm danger" data-part-del title="이 부분 삭제" aria-label="이 부분 삭제" ${n <= 1 ? 'disabled' : ''}>${icon('trash', 15)}</button></div>` : ''}
      <div class="rich">${richToolsHTML({ html: true })}<div class="input rich-area sa-part-b" contenteditable="true" role="textbox" aria-multiline="true" aria-label="썰 내용" data-ph="썰 내용을 붙여넣거나 적어요. 글자를 골라 위 버튼으로 꾸밀 수 있어요." style="min-height:10em">${cleanRichHtml(t.html || '')}</div></div>
    </div>`;
  const postForm = (p) => {
    const ro = p.canEdit === false;
    if (ro) return `<button type="button" class="btn ghost sm" data-act="back">${icon('arrow-left', 15)}<span>썰 목록</span></button>
      <p class="muted" style="margin-top:12px">${icon('lock', 14)} 이 썰은 고칠 수 없어요. 쓴 사람이 '나만 편집'으로 두었거나 잠긴 폴더예요.</p>
      <a class="btn ghost sm" href="${src.viewHref(p.id)}">${icon('eye', 15)}<span>원문 보기</span></a>`;
    const known = new Set(st.cfg.categories.map((c) => c.id));
    return `<button type="button" class="btn ghost sm" data-act="back">${icon('arrow-left', 15)}<span>썰 목록</span></button>
      <div class="sa-f">${lbl('제목')}<input class="input" data-pf="title" value="${esc(p.title)}" placeholder="썰 제목" maxlength="${src.room ? 200 : 120}"></div>
      <div class="sa-grid2">
        <div class="sa-f">${lbl('카테고리')}<select class="input" data-pf="category">${catOpts(false).map(([v, n]) => `<option value="${esc(v)}" ${(known.has(p.category) ? p.category : '') === v ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        <div class="sa-f">${lbl('날짜')}<input class="input" type="date" data-pf="date" value="${esc(p.date || '')}"></div>
      </div>
      <div class="sa-f">${lbl('태그')}<input class="input" data-pf="tags" value="${esc((p.tags || []).join(', '))}" placeholder="쉼표로 구분 (예: 달달, 현대AU, 단편)"></div>
      <label class="check"><input type="checkbox" data-pf="pinned" ${p.pinned ? 'checked' : ''}><span>목록 맨 위에 고정</span></label>
      <div class="sa-f">${lbl('요약 (선택)')}<textarea class="input" data-pf="summary" rows="2" placeholder="카드에 보이는 미리보기 문구예요. 비워두면 본문 앞부분이 보여요.">${esc(p.summary || '')}</textarea></div>
      ${lbl('본문')}${src.toggles ? '<p class="sa-hint" style="margin:-2px 0 8px">토글마다 소제목과 내용을 적어요. 아카이브에서는 소제목이 작은 제목으로 보여요.</p>' : ''}
      <div id="sa-parts">${p.parts.map((t, i, a) => partBox(t, i, a.length)).join('')}</div>
      ${src.toggles ? `<button type="button" class="btn ghost w sm" data-act="part-add">${icon('plus', 15)}<span>토글 추가</span></button>` : ''}
      <div class="toolbar-row"><button type="button" class="btn ghost sm danger" data-del-post="${esc(p.id)}">${icon('trash', 15)}<span>이 썰 삭제</span></button></div>`;
  };
  const bulkForm = () => `<button type="button" class="btn ghost sm" data-act="back">${icon('arrow-left', 15)}<span>썰 목록</span></button>
    ${group('여러 개 한번에 추가', `<p class="sa-hint">썰과 썰 사이를 <b>===</b> 한 줄로 구분해 붙여넣으세요.<br>· 첫 줄은 제목이 돼요.<br>· 둘째 줄이 <b>#태그 #태그</b> 형식이면 태그로 들어가요.<br>· 둘째 줄이 <b>@2026-12-01</b> 형식이면 날짜로 들어가요.<br>· 본문의 <b>**굵게**</b> 같은 간단 서식은 O-note 꾸밈으로 바뀌어요.</p>
      <div class="sa-f">${lbl('카테고리')}<select class="input" id="sa-bulk-cat">${catOpts(false).map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('')}</select></div>
      <textarea class="input" id="sa-bulk" rows="12" placeholder="첫 번째 썰 제목&#10;#태그1 #태그2&#10;@2026-12-01&#10;본문을 여기에...&#10;===&#10;두 번째 썰 제목&#10;본문..."></textarea>
      <button type="button" class="btn primary w" data-act="bulk-add" style="margin-top:10px">${icon('plus', 16)}<span>추가하기</span></button>`)}`;

  const tabCats = () => {
    const counts = {};
    st.posts.forEach((p) => { counts[p.category || ''] = (counts[p.category || ''] || 0) + 1; });
    return group('카테고리', `<div class="row-inline"><input class="input sm" id="sa-newcat" placeholder="새 카테고리 이름" maxlength="40"><button type="button" class="btn primary sm" data-act="cat-add">${icon('plus', 15)}<span>추가</span></button></div>
      ${st.cfg.categories.length ? `<div class="sa-items" style="margin-top:10px">${st.cfg.categories.map((c, i, a) => `<div class="sa-item sa-cat">
          <input class="input sm" data-bind="categories.${i}.name" value="${esc(c.name)}" aria-label="카테고리 이름" maxlength="40">
          <span class="chip">${counts[c.id] || 0}편</span>
          <button type="button" class="icon-btn sm" data-cat-move="${i}:-1" ${i === 0 ? 'disabled' : ''} title="위로" aria-label="위로">${icon('arrow-up', 15)}</button>
          <button type="button" class="icon-btn sm" data-cat-move="${i}:1" ${i === a.length - 1 ? 'disabled' : ''} title="아래로" aria-label="아래로">${icon('arrow-down', 15)}</button>
          <button type="button" class="icon-btn sm danger" data-cat-del="${i}" title="삭제" aria-label="삭제">${icon('trash', 15)}</button></div>`).join('')}</div>`
    : '<p class="muted sa-empty">카테고리가 없어요.</p>'}
      <p class="sa-hint">카테고리를 지우면 그 안의 썰은 '미분류'로 보여요. 순서는 아카이브 목록의 버튼 순서와 같아요.</p>`);
  };

  const tabDesign = () => {
    const P = st.R.PRESETS;
    return group('프리셋', `<div class="sa-presets">${Object.keys(P).map((k) => {
      const t = { ...st.R.DEFAULT_THEME, ...P[k].theme };
      return `<button type="button" class="sa-preset" data-preset="${k}"><i style="background:${esc(t.bg)};--c:${esc(t.cardBg)};--b:${esc(t.accent)}"></i>${esc(P[k].label)}</button>`;
    }).join('')}</div><p class="sa-hint">프리셋은 색상·글꼴만 바꾸고 나머지 설정은 그대로 둬요.</p>`, `<button type="button" class="btn ghost sm" data-act="theme-reset">기본값으로</button>`)
      + group('글씨체', `${fontF('본문 글씨체', 'theme.fontBody')}${fontF('제목 글씨체', 'theme.fontHeading')}
        <div class="sa-f">${lbl('웹폰트 CSS 직접 넣기 (선택)')}<textarea class="input code" data-bind="theme.customFontCss" rows="4" spellcheck="false" placeholder="@font-face { font-family: 'KyoboHandwriting2019'; src: url('https://…') format('woff'); }">${esc(st.cfg.theme.customFontCss || '')}</textarea>
        <p class="sa-hint">눈누(noonnu.cc) 등에서 복사한 @font-face 코드를 붙여넣고, 위에서 '직접 입력…'을 골라 같은 글꼴 이름을 적어 주세요.</p></div>`)
      + group('글씨 크기', `${range('본문', 'theme.baseSize', 10, 22, 0.5, 'px')}${range('섹션 제목', 'theme.headingSize', 10, 30, 0.5, 'px')}${range('썰 상세 제목', 'theme.postTitleSize', 12, 36, 0.5, 'px')}
        ${range('줄 간격', 'theme.lineHeight', 1.2, 2.6, 0.05)}${range('자간', 'theme.letterSpacing', -0.1, 0.2, 0.005, 'em')}
        ${select('본문 정렬', 'theme.contentAlign', [['left', '왼쪽'], ['center', '가운데'], ['justify', '양쪽']])}`)
      + group('색상', `<div class="sa-grid2">${colorF('배경', 'theme.bg')}${colorF('카드 배경', 'theme.cardBg')}${colorF('카드 테두리', 'theme.cardBorder')}${colorF('글자', 'theme.text')}
        ${colorF('흐린 글자', 'theme.muted')}${colorF('강조색', 'theme.accent')}${colorF('구분선', 'theme.line')}${colorF('썰 카드 배경', 'theme.itemBg')}
        ${colorF('썰 카드 테두리', 'theme.itemBorder')}${colorF('아이콘 (검색/홈)', 'theme.iconColor')}</div>
        ${imgF('배경 이미지 (선택)', 'theme.bgImage')}`)
      + group('카드 / 아이콘 모양', `${range('카드 너비', 'theme.cardWidth', 360, 1000, 2, 'px')}${range('카드 안쪽 여백', 'theme.cardPadding', 16, 90, 1, 'px')}
        ${range('카드 모서리', 'theme.cardRadius', 0, 30, 1, 'px')}${range('위쪽 여백 (내보낸 HTML)', 'theme.topMargin', 0, 240, 2, 'px')}
        ${check('카드 그림자', 'theme.cardShadow')}${range('아이콘 크기', 'theme.iconSize', 12, 30, 1, 'px')}
        ${range('작은 요소 모서리', 'theme.smallRadius', 0, 20, 1, 'px, 카테고리·썰 카드·입력창')}`);
  };

  const tabExport = () => group('① 티스토리 본문용 코드', `<p class="sa-hint">티스토리 글 안에 그대로 넣을 수 있는 코드예요. 스타일과 기능이 모두 이 코드 안에 들어 있어요.</p>
      <ol class="sa-hint"><li>티스토리 글쓰기 → 오른쪽 위 <b>기본모드</b> → <b>HTML</b></li><li>아래 코드를 전부 붙여넣고 발행</li><li>썰을 고친 다음엔 코드를 다시 복사해서 통째로 바꿔 주세요.</li></ol>
      <label class="check"><input type="checkbox" id="sa-embed" ${st.embed ? 'checked' : ''}><span>백업 데이터도 함께 넣기 <span class="muted small">(나중에 이 코드로 다시 불러올 수 있어요)</span></span></label>
      <textarea class="input code" id="sa-snippet" rows="6" readonly>코드를 만드는 중…</textarea>
      <div class="toolbar-row"><button type="button" class="btn primary sm" data-act="copy">${icon('copy', 15)}<span>코드 복사</span></button><button type="button" class="btn ghost sm" data-act="dl-snippet">${icon('download', 15)}<span>.txt로 저장</span></button></div>`)
    + group('② 독립 HTML 파일', `<p class="sa-hint">파일 하나로 된 완성 페이지예요. GitHub Pages, Neocities 등에 올리거나 보관용으로 저장하세요. 주소 뒤에 <code>#list</code>, <code>#post-…</code>로 바로 이동할 수 있어요.</p>
      <div class="toolbar-row"><button type="button" class="btn primary sm" data-act="dl-html">${icon('file-down', 15)}<span>HTML 파일 다운로드</span></button><button type="button" class="btn ghost sm" data-act="open-html">${icon('eye', 15)}<span>새 탭에서 보기</span></button></div>`)
    + group('③ 데이터 백업 · 불러오기', `<p class="sa-hint">썰과 꾸미기 설정은 O-note에 자동 저장돼요. 따로 보관하고 싶으면 JSON으로 받아 두세요.<br>예전 '썰 백업 아카이브 만들기' 사이트의 JSON 백업이나, 백업 데이터를 넣어 내보낸 HTML·코드도 불러올 수 있어요. 불러온 썰은 기존 썰에 <b>더해지고</b>, 기존 썰은 지워지지 않아요.</p>
      <div class="toolbar-row"><button type="button" class="btn ghost sm" data-act="dl-json">${icon('download', 15)}<span>JSON 백업 저장</span></button><button type="button" class="btn ghost sm" data-act="import">${icon('upload', 15)}<span>불러오기</span></button></div>`);

  const TABS = [['cover', 'image', '표지', tabCover], ['listset', 'list', '목록·검색', tabList], ['posts', 'scroll-text', '썰', tabPosts], ['cats', 'tags', '카테고리', tabCats], ['design', 'palette', '디자인', tabDesign], ['export', 'share', '내보내기', tabExport]];

  // ----- 그리기 -----
  const renderPanel = () => {
    const panel = root.querySelector('#sa-panel'); if (!panel) return;
    const y = panel.scrollTop;
    panel.innerHTML = TABS.find((t) => t[0] === st.tab)[3]();
    root.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === st.tab));
    bindRich(panel, { room: src.roomId });
    if (st.tab === 'export') fillExport();
    panel.scrollTop = y;
  };
  const previewTabs = () => {
    const btns = [['', '표지'], ['list', '목록'], ['search', '검색']];
    if (st.preview.startsWith('post:')) btns.push([st.preview, '이 썰']);
    const box = root.querySelector('#sa-pvsec');
    if (box) box.innerHTML = btns.map(([k, n]) => `<button type="button" data-pv="${esc(k)}" class="${k === st.preview ? 'on' : ''}">${esc(n)}</button>`).join('');
  };
  let pvTimer = null;
  const schedulePreview = () => { clearTimeout(pvTimer); pvTimer = setTimeout(renderPreview, 350); };
  let frame = null;
  const renderPreview = async () => {
    if (!st.alive || !frame) return;
    if (st.preview.startsWith('post:') && !st.posts.some((p) => `post:${p.id}` === st.preview)) st.preview = 'list';
    const data = await buildData(st.cfg, st.posts);
    if (!st.alive) return;
    frameRender(frame, src.key, data, { rid: st.cfg.site.rid, start: st.preview, keepScroll: st.keep, scroll: 0 });
    st.keep = true;
    previewTabs();
  };
  const exportData = async () => { const d = await buildData(st.cfg, st.posts); return d; };
  const fillExport = async () => {
    const out = root.querySelector('#sa-snippet'); if (!out) return;
    const d = await exportData();
    if (out.isConnected) out.value = st.R.renderSite(d, { mode: 'snippet', rid: st.cfg.site.rid, embedData: st.embed });
  };

  const setTab = (t) => {
    st.tab = t;
    if (t === 'posts') st.preview = st.postId ? `post:${st.postId}` : 'list';
    if (t === 'cats') st.preview = 'list';
    if (t === 'listset' && st.preview.startsWith('post:')) st.preview = 'list';
    if (t === 'cover') st.preview = '';
    st.keep = false;
    renderPanel(); renderPreview();
  };

  const draw = () => {
    root.innerHTML = `
      <div class="edit-head">
        <a class="btn ghost sm" href="${src.listHref}">${icon('arrow-left', 16)}<span>썰 백업</span></a>
        <span class="type-tag">${icon('layout-template', 14)} 썰 아카이브 편집${src.name ? ` · ${esc(src.name)}` : ''}</span>
        <span class="grow"></span>
        <span class="muted small" id="sa-state">자동 저장</span>
        <button type="button" class="btn primary sm" data-act="export">${icon('file-code', 15)}<span>HTML 코드 내보내기</span></button>
      </div>
      <div class="sa-wrap">
        <aside class="sa-ed card">
          <nav class="tabs sa-tabs" aria-label="꾸미기 항목">${TABS.map(([k, ic, n]) => `<button type="button" class="tab" data-tab="${k}">${icon(ic, 15)} ${n}</button>`).join('')}</nav>
          <div class="sa-panel" id="sa-panel"></div>
        </aside>
        <section class="sa-pv">
          <div class="sa-pv-bar"><div class="seg" id="sa-pvsec"></div>
            <div class="seg"><button type="button" data-device="desktop" class="on">${icon('layout-template', 14)} PC</button><button type="button" data-device="mobile">모바일</button></div></div>
          <div class="sa-frame" id="sa-frame"></div>
        </section>
      </div>`;
    frame = makeFrame({});
    root.querySelector('#sa-frame').appendChild(frame);
    renderPanel(); renderPreview();
  };

  // ----- 이벤트 -----
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'sa-q') {
      st.query = el.value; const pos = el.selectionStart;
      renderPanel(); const q = root.querySelector('#sa-q'); q?.focus(); try { q.setSelectionRange(pos, pos); } catch { /* noop */ }
      return;
    }
    if (el.dataset.rbind) { setPath(el.dataset.rbind, cleanInlineHtml(el.innerHTML)); cfgChanged(); return; }
    if (el.dataset.bind) {
      const path = el.dataset.bind; const kind = el.dataset.kind;
      let v;
      if (kind === 'bool') v = el.checked;
      else if (kind === 'notfalse') v = !!el.checked;
      else if (kind === 'num') { v = parseFloat(el.value); if (Number.isNaN(v)) return; } else v = el.value;
      setPath(path, v);
      root.querySelectorAll(`[data-bind="${path}"]`).forEach((o) => {
        if (o === el) return;
        if (o.type === 'color') { if (/^#[0-9a-f]{6}$/i.test(v)) o.value = v; } else if (o.type !== 'checkbox') o.value = v;
      });
      cfgChanged();
      return;
    }
    const p = cur(); if (!p) return;
    if (el.dataset.pf) {
      const k = el.dataset.pf;
      if (k === 'tags') p.tags = el.value.split(/[,，]/).map((s) => s.trim().replace(/^#/, '')).filter(Boolean);
      else if (k === 'pinned') p.pinned = el.checked;
      else p[k] = el.value;
      postChanged(p); return;
    }
    const box = el.closest('[data-part]'); if (!box) return;
    const part = p.parts.find((t) => t.id === box.dataset.part); if (!part) return;
    if (el.classList.contains('sa-part-t')) part.title = el.value;
    else if (el.classList.contains('sa-part-b')) part.html = cleanRichHtml(el.innerHTML);
    postChanged(p);
  });
  root.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.matches('[data-font]')) { setPath(el.dataset.font, el.value === '__custom' ? '' : el.value); cfgChanged(); renderPanel(); return; }
    if (el.id === 'sa-cat') { st.cat = el.value; renderPanel(); return; }
    if (el.id === 'sa-embed') { st.embed = el.checked; fillExport(); return; }
    if (el.dataset.bind || el.dataset.pf) el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id === 'sa-newcat' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); root.querySelector('[data-act="cat-add"]')?.click(); }
    if (e.key === 'Enter' && e.target.matches?.('[data-open-post]')) e.target.click();
  });
  root.addEventListener('click', async (e) => {
    const t = e.target; let el;
    if ((el = t.closest('[data-tab]'))) { if (st.tab === 'posts' && el.dataset.tab === 'posts') { await flushPost(); st.postId = null; st.bulk = false; } setTab(el.dataset.tab); return; }
    if ((el = t.closest('[data-pv]'))) { st.preview = el.dataset.pv; st.keep = false; renderPreview(); return; }
    if ((el = t.closest('[data-device]'))) {
      st.device = el.dataset.device;
      root.querySelectorAll('[data-device]').forEach((b) => b.classList.toggle('on', b === el));
      root.querySelector('#sa-frame').classList.toggle('mobile', st.device === 'mobile');
      return;
    }
    if ((el = t.closest('[data-preset]'))) {
      const pr = st.R.PRESETS[el.dataset.preset];
      const th = st.cfg.theme;
      const keep = Object.fromEntries(['cardWidth', 'cardPadding', 'imageSize', 'imagePosition', 'topMargin', 'customFontCss', 'baseSize', 'headingSize', 'postTitleSize', 'lineHeight', 'contentAlign', 'bgImage', 'imageHoverScale', 'imageRound'].map((k) => [k, th[k]]));
      st.cfg.theme = { ...st.R.DEFAULT_THEME, ...pr.theme, ...keep };
      cfgChanged(); renderPanel(); toast(`${pr.label} 적용`, 'ok'); return;
    }
    if ((el = t.closest('[data-img-up]'))) {
      const path = el.dataset.imgUp;
      const file = await pickFile('image/*'); if (!file) return;
      try { setState('사진 올리는 중…'); setPath(path, await src.saveImage(file)); cfgChanged(); renderPanel(); toast('이미지를 넣었어요', 'ok'); } catch { setState(''); toast('사진을 올리지 못했어요', 'error'); }
      return;
    }
    if ((el = t.closest('[data-img-del]'))) { setPath(el.dataset.imgDel, ''); cfgChanged(); renderPanel(); return; }
    if ((el = t.closest('[data-open-post]')) && !t.closest('[data-del-post]')) {
      await flushPost();
      st.postId = el.dataset.openPost; st.preview = `post:${st.postId}`; st.keep = false;
      renderPanel(); root.querySelector('#sa-panel').scrollTop = 0; renderPreview(); return;
    }
    if ((el = t.closest('[data-del-post]'))) {
      const id = el.dataset.delPost; const p = st.posts.find((x) => x.id === id); if (!p) return;
      if (!(await confirmBox(`'${p.title || '제목 없음'}' 썰을 지울까요? 썰 백업에서도 지워져요.`, '삭제', true))) return;
      if (st.dirtyPost?.id === id) st.dirtyPost = null;
      try { await src.deletePost(id); } catch (err) { toast(src.room ? roomErr(err) : '지우지 못했어요', 'error'); return; }
      st.posts = st.posts.filter((x) => x.id !== id);
      if (st.postId === id) { st.postId = null; st.preview = 'list'; }
      renderPanel(); renderPreview(); toast('지웠어요', 'ok'); return;
    }
    if ((el = t.closest('[data-cat-move]'))) {
      const [i, d] = el.dataset.catMove.split(':').map(Number); const a = st.cfg.categories; const j = i + d;
      if (j < 0 || j >= a.length) return;
      [a[i], a[j]] = [a[j], a[i]]; cfgChanged(); renderPanel(); return;
    }
    if ((el = t.closest('[data-cat-del]'))) {
      const i = +el.dataset.catDel; const c = st.cfg.categories[i];
      if (!(await confirmBox(`'${c.name}' 카테고리를 지울까요? 그 안의 썰은 미분류로 보여요.`, '삭제', true))) return;
      st.cfg.categories.splice(i, 1); cfgChanged(); renderPanel(); return;
    }
    const p = cur();
    if ((el = t.closest('[data-part-up],[data-part-down],[data-part-del]')) && p) {
      const id = el.closest('[data-part]').dataset.part; const i = p.parts.findIndex((x) => x.id === id);
      if (el.hasAttribute('data-part-del')) {
        const part = p.parts[i];
        if ((part.title || part.html) && !(await confirmBox('이 부분(토글)을 지울까요?', '삭제', true))) return;
        p.parts.splice(i, 1);
      } else {
        const j = el.hasAttribute('data-part-up') ? i - 1 : i + 1; if (j < 0 || j >= p.parts.length) return;
        [p.parts[i], p.parts[j]] = [p.parts[j], p.parts[i]];
      }
      postChanged(p); renderPanel(); return;
    }
    const act = t.closest('[data-act]')?.dataset.act; if (!act) return;
    if (act === 'back') { await flushPost(); st.postId = null; st.bulk = false; st.preview = 'list'; st.keep = false; renderPanel(); renderPreview(); return; }
    if (act === 'bulk') { st.bulk = true; renderPanel(); return; }
    if (act === 'part-add' && p) { const nt = { id: tid(), title: '', html: '' }; p.parts.push(nt); postChanged(p); renderPanel(); root.querySelector(`[data-part="${nt.id}"] .sa-part-t`)?.focus(); return; }
    if (act === 'add') return addPost();
    if (act === 'bulk-add') return bulkAdd();
    if (act === 'export') { await flushPost(); return exportDialog(src); }
    if (act === 'cat-add') {
      const inp = root.querySelector('#sa-newcat'); const name = inp.value.trim(); if (!name) { inp.focus(); return; }
      st.cfg.categories.push({ id: `c${sid()}`, name }); cfgChanged(); renderPanel(); root.querySelector('#sa-newcat')?.focus(); return;
    }
    if (act === 'theme-reset') { if (await confirmBox('디자인 설정을 모두 기본값으로 되돌릴까요?', '되돌리기')) { st.cfg.theme = { ...st.R.DEFAULT_THEME }; cfgChanged(); renderPanel(); } return; }
    if (act === 'copy') {
      await fillExport();
      const v = root.querySelector('#sa-snippet')?.value || '';
      try { await navigator.clipboard.writeText(v); toast('코드를 복사했어요', 'ok'); } catch { const ta = root.querySelector('#sa-snippet'); ta.select(); document.execCommand('copy'); toast('코드를 복사했어요', 'ok'); }
      return;
    }
    const name = fileBase(st.cfg.site.title);
    if (act === 'dl-snippet') { download(`${name}-tistory.txt`, st.R.renderSite(await exportData(), { mode: 'snippet', rid: st.cfg.site.rid, embedData: st.embed })); return; }
    if (act === 'dl-html') { download(`${name}.html`, st.R.renderSite(await exportData(), { mode: 'full', rid: st.cfg.site.rid }), 'text/html'); return; }
    if (act === 'open-html') {
      const w = window.open('', '_blank'); // 팝업 차단을 피하려고 먼저 엶
      const url = URL.createObjectURL(new Blob([st.R.renderSite(await exportData(), { mode: 'full', rid: st.cfg.site.rid })], { type: 'text/html;charset=utf-8' }));
      if (w) w.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return;
    }
    if (act === 'dl-json') { download(`${name}-backup-${today()}.json`, JSON.stringify(await exportData(), null, 2), 'application/json'); return; }
    if (act === 'import') importFile();
  });

  // 새 썰: 아카이브 편집기 안에서 바로 씀
  async function addPost() {
    const np = { title: '', date: today(), tags: [], category: st.cat !== '*' ? st.cat : (st.cfg.categories[0]?.id || ''), pinned: false, summary: '', parts: [{ id: src.toggles ? tid() : 'body', title: '', html: '' }] };
    try { setState('만드는 중…'); np.id = await src.createPost(np); } catch (err) { toast(src.room ? roomErr(err) : '만들지 못했어요', 'error'); setState(''); return; }
    np.canEdit = true; st.posts.unshift(np); st.tab = 'posts'; st.bulk = false; st.postId = np.id; st.preview = `post:${np.id}`; st.keep = false; setState('자동 저장됨');
    renderPanel(); renderPreview(); root.querySelector('[data-pf="title"]')?.focus();
  }

  // 여러 개 한번에 추가 (원래 아카이브와 같은 형식)
  const bulkAdd = async () => {
    const raw = (root.querySelector('#sa-bulk')?.value || '').replace(/\r\n?/g, '\n');
    const cat = root.querySelector('#sa-bulk-cat')?.value || '';
    const chunks = raw.split(/^\s*={3,}\s*$/m).map((s) => s.replace(/^\n+|\s+$/g, '')).filter(Boolean);
    if (!chunks.length) { toast('붙여넣은 내용이 없어요'); return; }
    const list = chunks.map((ch) => {
      const lines = ch.split('\n'); const title = lines.shift().trim(); let tags = []; let date = today();
      for (let k = 0; k < 2 && lines.length; k++) {
        const l = lines[0].trim();
        if (/^#\S/.test(l) && l.split(/\s+/).every((w) => /^#\S+/.test(w))) { tags = l.split(/\s+/).map((w) => w.slice(1)); lines.shift(); } else if (/^@\d{4}-\d{2}-\d{2}$/.test(l)) { date = l.slice(1); lines.shift(); }
      }
      return { title, date, tags, category: cat, pinned: false, summary: '', parts: [{ id: src.toggles ? tid() : 'body', title: '', html: markupToHtml(lines.join('\n').replace(/^\n+/, '')) }] };
    });
    await addMany(list);
    st.bulk = false; renderPanel(); renderPreview();
  };
  const addMany = async (list) => {
    let n = 0;
    setState('추가하는 중…');
    for (const p of list) {
      try { p.id = await src.createPost(p); p.canEdit = true; st.posts.unshift(p); n++; } catch (err) { toast(src.room ? roomErr(err) : '일부 썰을 추가하지 못했어요', 'error'); break; }
    }
    setState('자동 저장됨');
    toast(`${n}편을 추가했어요`, 'ok');
    return n;
  };

  // 예전 아카이브 JSON / 백업 데이터가 든 HTML·코드 불러오기: 꾸미기 설정은 바꾸고, 썰은 더함
  const importFile = async () => {
    const file = await pickFile('.json,.html,.htm,.txt,application/json,text/html,text/plain'); if (!file) return;
    const txt = await file.text();
    let d = null;
    try { d = JSON.parse(txt); } catch { d = st.R.extractData(txt); }
    if (!d || typeof d !== 'object' || !d.site) { toast('불러올 수 없는 파일이에요. JSON 백업이나 백업 데이터를 넣어 내보낸 HTML·코드만 불러올 수 있어요.', 'error'); return; }
    const posts = Array.isArray(d.posts) ? d.posts : [];
    if (!(await confirmBox(`꾸미기 설정(표지·디자인·카테고리)을 이 파일로 바꾸고, 썰 ${posts.length}편을 더할까요? 지금 있는 썰은 그대로 남아요.`, '불러오기'))) return;
    const cfg = normConfig(d, src.name);
    // 데이터 URL 사진은 저장소로 옮김 (설정이 너무 커지지 않게)
    for (const path of ['site.image', 'theme.bgImage']) {
      const v = path.split('.').reduce((o, k) => o?.[k], cfg);
      if (typeof v === 'string' && v.startsWith('data:image/')) {
        try { const blob = await (await fetch(v)).blob(); const ref = await src.saveImage(new File([blob], 'image', { type: blob.type })); const ks = path.split('.'); cfg[ks[0]][ks[1]] = ref; } catch { /* 그대로 둠 */ }
      }
    }
    cfg.site.rid = st.cfg.site.rid;
    st.cfg = cfg; cfgChanged();
    const known = new Set(cfg.categories.map((c) => c.id));
    const list = posts.map((p) => ({
      title: String(p.title || ''), date: /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : today(),
      tags: (Array.isArray(p.tags) ? p.tags : String(p.tags || '').split(',')).map((x) => String(x).trim()).filter(Boolean),
      category: known.has(p.category) ? p.category : '', pinned: !!p.pinned, summary: String(p.summary || ''),
      parts: [{ id: src.toggles ? tid() : 'body', title: '', html: /class="ss-html"/.test(p.html || '') ? cleanRichHtml(p.html) : p.html != null ? cleanInlineHtml(String(p.html).replace(/<h4 class="ss-sub">([\s\S]*?)<\/h4>/g, '<b>$1</b><br>').replace(/<\/p>/g, '</p><br><br>')).replace(/(?:<br>\s*){3,}/g, '<br><br>') : markupToHtml(String(p.content || '')) }],
    }));
    if (list.length) await addMany(list.reverse());
    st.postId = null; st.bulk = false; st.preview = '';
    renderPanel(); renderPreview();
  };

  (async () => {
    try { st.R = await loadRenderer(); st.posts = await src.listPosts(); } catch (e) {
      if (st.alive) root.innerHTML = emptyState('cloud-off', '불러오지 못했어요', src.room ? roomErr(e) : '잠시 후 다시 시도해 주세요.', `<a class="btn primary" href="${src.listHref}">썰 백업으로</a>`);
      return;
    }
    if (!st.alive) return;
    const raw = src.getConfig();
    st.cfg = normConfig(raw, src.name);
    if (!raw) src.saveConfig(clone(st.cfg)); // 처음 열면 기본 설정을 저장 (미리보기 주소 rid 고정)
    // 아카이브 보기에서 '새 썰' / 썰 '편집'으로 들어온 경우: 썰 탭의 그 썰을 바로 엶
    if (opts.post && opts.post !== 'new' && st.posts.some((p) => p.id === opts.post)) { st.tab = 'posts'; st.postId = opts.post; st.preview = `post:${opts.post}`; }
    draw();
    if (opts.post === 'new') {
      history.replaceState(null, '', location.href.replace(/([?&])post=new&?/, '$1').replace(/[?&]$/, ''));
      addPost();
    }
  })();

  return { cleanup: () => { st.alive = false; flushPost(); } };
}

// ---------------- HTML 코드로 내보내기 (아카이브 보기·편집 화면 공용) ----------------
export async function exportDialog(src) {
  let R; let posts;
  try { R = await loadRenderer(); posts = await src.listPosts(); } catch (e) { toast(src.room ? roomErr(e) : '불러오지 못했어요', 'error'); return; }
  const cfg = normConfig(src.getConfig(), src.name);
  const data = await buildData(cfg, posts);
  const name = fileBase(cfg.site.title);
  const code = (kind, embed) => (kind === 'full' ? R.renderSite(data, { mode: 'full', rid: cfg.site.rid }) : R.renderSite(data, { mode: 'snippet', rid: cfg.site.rid, embedData: embed }));
  await modal({
    title: '아카이브 HTML 코드 내보내기',
    wide: true,
    body: `<div class="form">
      <div class="seg full" role="group" aria-label="코드 종류"><button type="button" class="on" data-kind="full">${icon('file-code', 15)} HTML 파일 전체</button><button type="button" data-kind="snippet">${icon('code-xml', 15)} 티스토리·블로그 본문용</button></div>
      <p class="sa-hint" id="ex-hint"></p>
      <label class="check" id="ex-embed-row" hidden><input type="checkbox" id="ex-embed" checked><span>백업 데이터도 함께 넣기 <span class="muted small">(나중에 이 코드로 다시 불러올 수 있어요)</span></span></label>
      <textarea class="input code" id="ex-code" rows="10" readonly spellcheck="false"></textarea>
      <p class="sa-hint">썰 ${posts.length}편 · 표지·디자인·카테고리가 모두 이 코드 하나에 들어 있어요.${posts.hidden ? ` 비밀번호 글 등 볼 수 없는 썰 ${posts.hidden}편은 빠져요.` : ''}</p>
    </div>`,
    actions: [
      { label: '새 탭에서 보기', cls: 'ghost', icon: 'eye', value: () => { const url = URL.createObjectURL(new Blob([code('full')], { type: 'text/html;charset=utf-8' })); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000); return false; } },
      { label: '파일로 저장', cls: 'ghost', icon: 'download', value: (w) => { const k = w.querySelector('[data-kind].on').dataset.kind; if (k === 'full') download(`${name}.html`, code('full'), 'text/html'); else download(`${name}-tistory.txt`, code('snippet', w.querySelector('#ex-embed').checked)); return false; } },
      { label: '코드 복사', cls: 'primary', icon: 'copy', value: async (w) => { const ta = w.querySelector('#ex-code'); try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); } toast('코드를 복사했어요', 'ok'); return false; } },
    ],
    onOpen: (w) => {
      const fill = () => {
        const k = w.querySelector('[data-kind].on').dataset.kind;
        w.querySelector('#ex-embed-row').hidden = k !== 'snippet';
        w.querySelector('#ex-hint').innerHTML = k === 'full'
          ? '파일 하나로 된 완성 페이지예요. 복사해서 .html 파일로 저장하거나 GitHub Pages·Neocities 등에 올리면 그대로 열려요. 주소 뒤에 <code>#list</code>, <code>#post-…</code>로 바로 이동할 수 있어요.'
          : '티스토리 글쓰기 → 오른쪽 위 <b>기본모드</b> → <b>HTML</b>로 바꾼 뒤 그대로 붙여넣고 발행하세요. 썰을 고친 뒤엔 코드를 다시 복사해서 통째로 바꿔 주세요.';
        w.querySelector('#ex-code').value = code(k, w.querySelector('#ex-embed').checked);
      };
      w.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => { w.querySelectorAll('[data-kind]').forEach((x) => x.classList.toggle('on', x === b)); fill(); }));
      w.querySelector('#ex-embed').addEventListener('change', fill);
      fill();
    },
  });
}
