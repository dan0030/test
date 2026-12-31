// 플레이리스트: 유튜브 링크를 모아 폴더별 플레이리스트를 만들고 이어서 재생
// - 저장: 폴더 data.playlists = [{ id, title, desc, at, tracks: [{ id, v(영상 id), title, by, note }] }] (사진·커미션과 같은 방식)
// - 재생은 js/player.js (화면을 옮겨도 이어짐)
import { get, update, uuid } from '../store.js';
import { icon, esc, emptyState, modal, toast, confirmBox } from '../ui.js';
import { attachListDrag, dragHandle } from '../listdrag.js';
import { play, onPlayer, nowPlaying, stop } from '../player.js';
import { allView, pickFolder, folderTag } from './folder-extras.js';

const MAX_TRACKS = 200;
const MAX_LISTS = 50;
const thumb = (v) => `https://i.ytimg.com/vi/${v}/mqdefault.jpg`;
const watch = (v) => `https://www.youtube.com/watch?v=${v}`;
const listsOf = (f) => f.data.playlists || [];
export const playlistCount = (d) => (d.playlists || []).length;

// ---------------- 유튜브 링크 읽기 ----------------
const ID = /^[\w-]{11}$/;
export function videoId(raw) {
  let u;
  try { u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`); } catch { return ''; }
  const h = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const seg = u.pathname.split('/').filter(Boolean);
  let id = '';
  if (h === 'youtu.be') id = seg[0];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = ['shorts', 'live', 'embed', 'v'].includes(seg[0]) ? seg[1] : u.searchParams.get('v');
  return ID.test(id || '') ? id : '';
}
// 여러 링크를 한꺼번에 붙여넣어도 읽음 → { ids, bad(읽지 못한 수), list(재생목록 주소만 있음) }
export function readLinks(text) {
  const parts = String(text || '').split(/[\s,]+|(?=https?:\/\/)/i).filter(Boolean);
  const ids = []; let bad = 0; let list = false;
  parts.forEach((p) => {
    const id = videoId(p);
    if (id) { if (!ids.includes(id)) ids.push(id); } else { bad++; if (/youtube\.com\/playlist\?/i.test(p)) list = true; }
  });
  return { ids, bad, list };
}
const linkError = (r) => (r.list ? '유튜브 재생목록 주소는 아직 읽을 수 없어요. 영상 링크를 하나씩 넣어 주세요' : '유튜브 영상 링크를 확인해 주세요');

// ---------------- 저장 ----------------
const save = (fid, fn) => update(fid, (d) => ({ ...d, playlists: fn(d.playlists || []) }), { silent: true });
const patchList = (fid, pid, fn) => save(fid, (ls) => ls.map((p) => (p.id === pid ? { ...p, ...fn(p) } : p)));
const patchTrack = (fid, pid, tid, x) => patchList(fid, pid, (p) => ({ tracks: p.tracks.map((t) => (t.id === tid ? { ...t, ...x } : t)) }));
const newTracks = (ids) => ids.map((v) => ({ id: uuid(), v, title: '', by: '', note: '' }));

// 제목 채우기: 유튜브 공식 oEmbed 로 읽고, 못 읽으면 재생할 때 유튜브 재생창이 알려주는 제목을 씀
const fillTitle = (fid, pid, tid, title, by = '') => {
  const t = get(fid)?.data.playlists?.find((p) => p.id === pid)?.tracks.find((x) => x.id === tid);
  if (!t || t.title || !title) return false;
  patchTrack(fid, pid, tid, { title: title.slice(0, 200), by: by.slice(0, 80) });
  return true;
};
async function oembed(v) {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch(v))}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
async function fetchTitles(fid, pid, tracks, done) {
  const queue = [...tracks];
  const work = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const r = await oembed(t.v);
      if (r?.title && fillTitle(fid, pid, t.id, String(r.title), String(r.author_name || ''))) done();
    }
  };
  await Promise.all([work(), work(), work(), work()]);
}
onPlayer((i) => { if (i.meta && i.pid) fillTitle(i.fid, i.pid, i.tid, i.meta.title, i.meta.by); });

// ---------------- 화면 ----------------
/** 왼쪽 메뉴 '플레이리스트': 모든 폴더 */
export function renderAllPlaylists(root, q) {
  allView(root, q, {
    key: 'playlists', ic: 'music', title: '플레이리스트', desc: '유튜브 링크로 만든 플레이리스트를 한곳에서 듣고 관리해요.',
    render: (b, fs, cur) => show(b, fs, cur, q.get('pl'), (pl) => `#/playlists${cur || pl ? '?' : ''}${[cur && `f=${cur.id}`, pl && `pl=${pl}`].filter(Boolean).join('&')}`),
  });
}
/** 폴더 안 '플레이리스트' 탭 */
export function renderFolderPlaylists(body, f, q) {
  show(body, [f], f, q.get('pl'), (pl) => `#/folder/${f.id}?tab=music${pl ? `&pl=${pl}` : ''}`);
}

function show(body, folders, single, pl, href) {
  const f = pl && folders.find((x) => listsOf(x).some((p) => p.id === pl));
  if (f) detail(body, f, pl, href); else overview(body, folders, single, href);
}

function overview(body, folders, single, href) {
  const rows = folders.flatMap((f) => listsOf(f).map((p) => ({ f, p })));
  const add = `<button type="button" class="btn primary" data-new>${icon('plus', 16)} 새 플레이리스트</button>`;
  body.innerHTML = `
    <p class="hint">${icon('info', 14)} 유튜브 링크를 모아 플레이리스트를 만들어요. 테마곡이나 작업용 노래를 모아 두면, 다른 화면에서 글을 쓰는 동안에도 이어서 재생돼요.</p>
    ${rows.length ? `<div class="toolbar-row">${add}</div><div class="ytl-grid">${rows.map(({ f, p }) => `
      <article class="card ytl-card">
        <a class="ytl-cover" href="${href(p.id)}" tabindex="-1" aria-hidden="true">${p.tracks.length ? p.tracks.slice(0, p.tracks.length >= 4 ? 4 : 1).map((t) => `<img src="${thumb(t.v)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('') : icon('music', 34)}</a>
        <div class="ytl-body">
          ${single ? '' : `<div>${folderTag(f)}</div>`}
          <a class="ytl-title" href="${href(p.id)}">${esc(p.title)}</a>
          ${p.desc ? `<p>${esc(p.desc)}</p>` : ''}
          <div class="ytl-foot"><span class="muted small">${icon('music', 13)} ${p.tracks.length}곡</span>
            ${p.tracks.length ? `<button type="button" class="btn ghost sm" data-play="${esc(p.id)}" data-f="${esc(f.id)}">${icon('play', 14)} 재생</button>` : ''}</div>
        </div>
      </article>`).join('')}</div>`
    : emptyState('music', '아직 플레이리스트가 없어요', '좋아하는 유튜브 노래 링크를 붙여넣어 첫 플레이리스트를 만들어 보세요.', add)}`;
  body.querySelector('[data-new]').onclick = async () => {
    const f = single || await pickFolder(folders, '플레이리스트를 담을 폴더');
    if (!f) return;
    if (listsOf(f).length >= MAX_LISTS) { toast(`플레이리스트는 폴더마다 ${MAX_LISTS}개까지 만들 수 있어요`, 'error'); return; }
    const v = await listDialog();
    if (!v) return;
    const p = { id: uuid(), title: v.title, desc: v.desc, at: new Date().toISOString(), tracks: newTracks(v.ids) };
    save(f.id, (ls) => [p, ...ls]);
    location.hash = href(p.id);
    fetchTitles(f.id, p.id, p.tracks, () => document.dispatchEvent(new Event('onote-pl')));
  };
  body.querySelector('.ytl-grid')?.addEventListener('click', (e) => { const b = e.target.closest('[data-play]'); if (b) play(b.dataset.f, b.dataset.play); });
}

function listDialog(old = null) {
  return modal({
    title: old ? '플레이리스트 수정' : '새 플레이리스트',
    body: `<label class="lbl">이름</label><input class="input" id="ytl-t" maxlength="80" value="${esc(old?.title || '')}" placeholder="예: 최애 테마곡, 새벽 작업용">
      <label class="lbl">설명 <span class="muted small">(비워도 돼요)</span></label><input class="input" id="ytl-d" maxlength="200" value="${esc(old?.desc || '')}" placeholder="예: 이 둘을 생각하며 듣는 노래">
      ${old ? '' : `<label class="lbl">유튜브 링크 <span class="muted small">(여러 개를 한꺼번에, 나중에 넣어도 돼요)</span></label>
      <textarea class="input" id="ytl-l" rows="4" placeholder="https://youtu.be/…&#10;https://www.youtube.com/watch?v=…"></textarea>`}`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: old ? '저장' : '만들기', cls: 'primary', icon: 'check', value: (w) => {
        const title = w.querySelector('#ytl-t').value.trim();
        if (!title) { toast('플레이리스트 이름을 입력해 주세요', 'error'); return false; }
        const r = readLinks(w.querySelector('#ytl-l')?.value);
        if (r.bad) { toast(linkError(r), 'error'); return false; }
        if (r.ids.length > MAX_TRACKS) { toast(`한 플레이리스트에 ${MAX_TRACKS}곡까지 넣을 수 있어요`, 'error'); return false; }
        return { title, desc: w.querySelector('#ytl-d').value.trim(), ids: r.ids };
      },
    }],
  });
}

function detail(body, f, pid, href) {
  const cur = () => listsOf(get(f.id) || { data: {} }).find((p) => p.id === pid);
  body.innerHTML = '<div class="ytl-page"></div>';
  const host = body.firstElementChild; // 다시 그려도 바뀌지 않는 상자 (끌기는 여기에 한 번만 붙임)
  const mark = () => {
    const n = nowPlaying();
    host.querySelectorAll('.ytl-track').forEach((li) => li.classList.toggle('on', n?.pid === pid && n.tid === li.dataset.id));
  };
  const draw = () => {
    const p = cur();
    if (!p) { location.hash = href(''); return; }
    const typed = host.querySelector('#ytl-add')?.value || '';
    const focused = document.activeElement?.id === 'ytl-add';
    host.innerHTML = `
      <a class="btn ghost sm" href="${href('')}">${icon('arrow-left', 15)}<span>목록</span></a>
      <div class="ytl-head">
        <div><h2>${esc(p.title)}</h2>${p.desc ? `<p class="muted">${esc(p.desc)}</p>` : ''}<span class="muted small">${icon('music', 13)} ${p.tracks.length}곡</span></div>
        <div class="btn-row">
          ${p.tracks.length ? `<button type="button" class="btn primary" data-a="play">${icon('play', 16)} 전체 재생</button><button type="button" class="btn ghost" data-a="shuffle">${icon('shuffle', 16)} 섞어서 재생</button>` : ''}
          <button type="button" class="btn ghost" data-a="edit" aria-label="플레이리스트 수정" title="플레이리스트 수정">${icon('pencil', 16)}</button>
          <button type="button" class="btn ghost danger" data-a="del" aria-label="플레이리스트 지우기" title="플레이리스트 지우기">${icon('trash', 16)}</button>
        </div>
      </div>
      <form class="wd-url ytl-add"><input class="input" id="ytl-add" autocomplete="off" placeholder="유튜브 링크 붙여넣기 (여러 개도 돼요)" aria-label="유튜브 링크" value="${esc(typed)}"><button class="btn primary">${icon('plus', 16)} 곡 추가</button></form>
      ${p.tracks.length ? `<ul class="ytl-tracks">${p.tracks.map((t) => `<li class="ytl-track" data-id="${esc(t.id)}">
          ${dragHandle(icon('grip-vertical', 16))}
          <button type="button" class="ytl-th" data-a="track" aria-label="${esc(t.title || '이 곡')} 재생"><img src="${thumb(t.v)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span>${icon('play', 18)}</span></button>
          <div class="ytl-tt"><b>${esc(t.title || '제목 미확인 (재생하면 채워져요)')}</b>${t.by || t.note ? `<span class="muted small">${esc([t.by, t.note].filter(Boolean).join(' · '))}</span>` : ''}</div>
          <button type="button" class="icon-btn sm" data-a="tedit" title="제목·메모 고치기" aria-label="제목·메모 고치기">${icon('pencil', 15)}</button>
          <button type="button" class="icon-btn sm" data-a="tdel" title="빼기" aria-label="빼기">${icon('x', 15)}</button>
        </li>`).join('')}</ul>` : emptyState('music', '아직 노래가 없어요', '위 칸에 유튜브 링크를 붙여넣어 주세요.')}`;
    if (focused) host.querySelector('#ytl-add').focus();
    mark();
  };
  draw();
  const off = onPlayer((i) => { if (!host.isConnected) { off(); return; } if (i.meta) { if (host.querySelector('.ld-dragging')) return; const b = host.querySelector(`.ytl-track[data-id="${i.tid}"] b`); const t = cur()?.tracks.find((x) => x.id === i.tid); if (b && t?.title) b.textContent = t.title; } mark(); });
  const refill = () => { if (!host.isConnected) { document.removeEventListener('onote-pl', refill); return; } if (!host.querySelector('.ld-dragging')) draw(); };
  document.addEventListener('onote-pl', refill);
  attachListDrag(host, { item: '.ytl-track', onDrop: (ids) => { patchList(f.id, pid, (p) => ({ tracks: ids.map((id) => p.tracks.find((t) => t.id === id)).filter(Boolean) })); draw(); } });

  host.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = host.querySelector('#ytl-add');
    const r = readLinks(inp.value);
    if (!r.ids.length) { toast(linkError(r), 'error'); return; }
    const have = cur().tracks;
    const fresh = r.ids.filter((v) => !have.some((t) => t.v === v));
    if (have.length + fresh.length > MAX_TRACKS) { toast(`한 플레이리스트에 ${MAX_TRACKS}곡까지 넣을 수 있어요`, 'error'); return; }
    inp.value = '';
    if (!fresh.length) { toast('이미 들어 있는 곡이에요'); return; }
    const ts = newTracks(fresh);
    patchList(f.id, pid, (p) => ({ tracks: [...p.tracks, ...ts] }));
    draw();
    toast(`${ts.length}곡을 추가했어요${r.bad ? ` (읽지 못한 링크 ${r.bad}개는 뺐어요)` : ''}`, 'ok');
    fetchTitles(f.id, pid, ts, refill);
  });
  host.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    const p = cur(); if (!p) return;
    const t = p.tracks.find((x) => x.id === e.target.closest('.ytl-track')?.dataset.id);
    if (a === 'play') play(f.id, pid, null, { shuffle: false });
    if (a === 'shuffle') play(f.id, pid, null, { shuffle: true });
    if (a === 'track' && t) play(f.id, pid, t.id);
    if (a === 'edit') { const v = await listDialog(p); if (v) { patchList(f.id, pid, () => ({ title: v.title, desc: v.desc })); draw(); } }
    if (a === 'del' && await confirmBox(`'${p.title}' 플레이리스트를 지울까요?`, '지우기', true)) {
      if (nowPlaying()?.pid === pid) stop();
      save(f.id, (ls) => ls.filter((x) => x.id !== pid));
      location.hash = href('');
    }
    if (a === 'tdel' && t) { patchList(f.id, pid, (x) => ({ tracks: x.tracks.filter((y) => y.id !== t.id) })); draw(); }
    if (a === 'tedit' && t) {
      const v = await modal({
        title: '곡 정보 고치기',
        body: `<label class="lbl">제목</label><input class="input" id="tr-t" maxlength="200" value="${esc(t.title)}"><label class="lbl">메모 <span class="muted small">(비워도 돼요)</span></label><input class="input" id="tr-n" maxlength="200" value="${esc(t.note)}" placeholder="예: 2화 이별 장면, 가사가 딱이에요">`,
        actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', value: (w) => ({ title: w.querySelector('#tr-t').value.trim(), note: w.querySelector('#tr-n').value.trim() }) }],
      });
      if (v) { patchTrack(f.id, pid, t.id, v); draw(); }
    }
  });
}
