// 썰 백업: 트위터 등에 풀었던 썰을 '토글'(접었다 펴는 칸)로 정리해 보관
// - 문서 하나 = 제목 · 날짜 · 태그 · 토글 여러 개(소제목 + 내용)
// - 목록은 제목 리스트 / 날짜별 / 태그별로 모아보기
import { all, get, create, update, settings } from '../store.js';
import { icon, esc, emptyState, toast, confirmBox, timeAgo, debounce } from '../ui.js';
import { pageHead, folderPicker, bindFolderPicker, bookmarkBtn, bindBookmark, tagInput, bindTags, deleteItem, folderFilter } from '../common.js';
import { startCount, trackText } from '../stats.js';
import { shareButton, bindShareButton } from '../share.js';
import { richToolsHTML, bindRich, richOrText, cleanRichHtml } from '../form.js';
import { getViewMode, setViewMode, viewSwitch, bindViewSwitch, mountArchive, personalSource, exportDialog } from './ssul-archive.js';

const tid = () => crypto.randomUUID().slice(0, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dateOf = (it) => it.data.date || (it.created_at || '').slice(0, 10);
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return y && m ? `${y}년 ${+m}월` : '날짜 없음'; };
const dayLabel = (d) => { const [y, m, dd] = (d || '').split('-'); return y ? `${+m}월 ${+dd}일` : ''; };
const textOf = (it) => [it.data.title, ...(it.data.toggles || []).map((t) => `${t.title} ${t.body}`)].join(' ');
// 토글 내용: 꾸민 글은 t.html, 검색·글자 수·요약용 일반 글자는 t.body (예전 썰은 body만 있음)
const bodyHtml = (t) => richOrText(t.html, t.body);

export function newSsul(folderId) {
  const it = create('ssul', { title: '', date: today(), tags: [], toggles: [{ id: tid(), title: '', body: '', open: true }], folders: folderId ? [folderId] : [] });
  location.hash = `#/ssul/${it.id}/edit`;
}

export function ssulSummary(it) {
  const ts = it.data.toggles || [];
  return ts.map((t) => t.title).filter(Boolean).slice(0, 4).join(' · ') || (ts[0]?.body || '').slice(0, 120);
}

// ---------------- 목록 ----------------
export function renderList(root, q) {
  // 보기 방식: 썰 백업 아카이브(Carrd 스타일 페이지) / 기존 목록
  if (q.get('view') === 'archive' || q.get('view') === 'classic') setViewMode(q.get('view'));
  if (getViewMode() === 'archive') return renderArchiveList(root, q);
  const view = ['title', 'date', 'tag'].includes(q.get('v')) ? q.get('v') : 'date';
  const s = (q.get('q') || '').trim().toLowerCase();
  const tag = q.get('tag') || '';
  const f = q.get('f');
  let items = all('ssul');
  if (f) items = items.filter((i) => (i.data.folders || []).includes(f));
  if (s) items = items.filter((i) => textOf(i).toLowerCase().includes(s));
  if (tag) items = items.filter((i) => (i.data.tags || []).includes(tag));
  const allTags = new Map();
  all('ssul').forEach((i) => (i.data.tags || []).forEach((t) => allTags.set(t, (allTags.get(t) || 0) + 1)));
  const qs = (patch) => { const p = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => (v ? p.set(k, v) : p.delete(k))); const str = p.toString(); return `#/ssul${str ? `?${str}` : ''}`; };

  const row = (it) => `<a class="ssul-row" href="#/ssul/${it.id}">
      <span class="sr-t">${esc(it.data.title || '제목 없는 썰')}</span>
      <span class="sr-meta">${(it.data.tags || []).slice(0, 3).map((t) => `<span class="chip">#${esc(t)}</span>`).join('')}<span class="muted small">${esc(dateOf(it))} · 토글 ${(it.data.toggles || []).length}</span></span>
    </a>`;

  let body = '';
  if (!items.length) {
    body = emptyState('scroll-text', s || tag ? '찾는 썰이 없어요' : '아직 백업한 썰이 없어요', s || tag ? '검색어나 태그를 바꿔보세요.' : '트위터 등에 풀었던 썰을 토글로 정리해 두세요.',
      s || tag ? '' : `<button class="btn primary" id="ss-new2">${icon('plus', 18)} 첫 썰 백업하기</button>`);
  } else if (view === 'title') {
    const sorted = [...items].sort((a, b) => (a.data.title || '').localeCompare(b.data.title || '', 'ko'));
    body = `<div class="ssul-list card">${sorted.map(row).join('')}</div>`;
  } else if (view === 'date') {
    const groups = new Map();
    [...items].sort((a, b) => dateOf(b).localeCompare(dateOf(a))).forEach((it) => {
      const k = dateOf(it).slice(0, 7) || '-';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });
    body = [...groups].map(([k, list]) => `<section class="ssul-group"><h2 class="sec-h">${icon('calendar', 17)} <span>${monthLabel(k)}</span> <span class="muted small">${list.length}</span></h2>
      <div class="ssul-list card">${list.map((it) => row(it).replace('<span class="sr-t">', `<span class="sr-day">${dayLabel(dateOf(it))}</span><span class="sr-t">`)).join('')}</div></section>`).join('');
  } else {
    const groups = new Map();
    items.forEach((it) => { const ts = (it.data.tags || []).length ? it.data.tags : ['']; ts.forEach((t) => { if (tag && t !== tag) return; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(it); }); });
    const keys = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : (groups.get(b).length - groups.get(a).length) || a.localeCompare(b, 'ko')));
    body = keys.map((k) => `<section class="ssul-group"><h2 class="sec-h">${icon('tag', 17)} <span>${k ? `#${esc(k)}` : '태그 없음'}</span> <span class="muted small">${groups.get(k).length}</span></h2>
      <div class="ssul-list card">${groups.get(k).sort((a, b) => dateOf(b).localeCompare(dateOf(a))).map(row).join('')}</div></section>`).join('');
  }

  root.innerHTML = `
    ${pageHead('scroll-text', '썰 백업', '풀었던 썰을 토글로 정리해 두고, 날짜·태그·제목으로 모아봐요.', `<button class="btn primary" id="ss-new">${icon('plus', 18)} 새 썰</button>`)}
    ${viewSwitch('classic')}
    ${folderFilter(f)}
    <div class="ssul-bar">
      <div class="seg">${[['date', 'calendar', '날짜별'], ['tag', 'tag', '태그별'], ['title', 'list', '제목 리스트']].map(([k, ic, n]) => `<a class="seg-a ${view === k ? 'on' : ''}" href="${qs({ v: k === 'date' ? '' : k })}">${icon(ic, 14)} ${n}</a>`).join('')}</div>
      <form class="mini-search" id="ss-s">${icon('search', 15)}<input name="q" placeholder="제목·내용 검색" value="${esc(q.get('q') || '')}"></form>
    </div>
    ${allTags.size ? `<div class="filter-row">${icon('tag', 15)}<a class="fchip ${!tag ? 'on' : ''}" href="${qs({ tag: '' })}">모든 태그</a>${[...allTags].sort((a, b) => b[1] - a[1]).map(([t, n]) => `<a class="fchip ${tag === t ? 'on' : ''}" href="${qs({ tag: t })}">#${esc(t)} <span class="muted">${n}</span></a>`).join('')}</div>` : ''}
    ${body}`;
  root.querySelectorAll('#ss-new,#ss-new2').forEach((b) => (b.onclick = () => newSsul(f)));
  bindViewSwitch(root, () => renderList(root, q));
  root.querySelector('#ss-s').onsubmit = (e) => { e.preventDefault(); location.hash = qs({ q: e.target.q.value.trim() }); };
}

// 아카이브로 보기: 기존 썰을 그대로 '썰 백업 아카이브' 페이지로 보여줌
function renderArchiveList(root, q) {
  const f = q.get('f') || '';
  const src = personalSource(f);
  root.innerHTML = `
    ${pageHead('scroll-text', '썰 백업', '풀었던 썰을 아카이브 페이지로 모아봐요. 꾸미기에서 표지·디자인을 바꾸고 티스토리·HTML로 내보낼 수 있어요.',
    `<button class="btn ghost" id="ss-export">${icon('file-code', 18)} HTML 코드 내보내기</button><a class="btn ghost" href="${src.editorHref}">${icon('palette', 18)} 아카이브 꾸미기</a><a class="btn primary" href="${src.editorLink('new')}">${icon('plus', 18)} 새 썰</a>`)}
    ${viewSwitch('archive')}
    ${folderFilter(f)}
    <div id="ss-archive"></div>`;
  root.querySelector('#ss-export').onclick = () => exportDialog(src);
  bindViewSwitch(root, () => renderList(root, q));
  mountArchive(root.querySelector('#ss-archive'), src);
}

// ---------------- 보기 ----------------
export function renderView(root, id) {
  const it = get(id);
  if (!it || it.type !== 'ssul') { root.innerHTML = emptyState('scroll-text', '썰을 찾을 수 없어요', ''); return; }
  const d = it.data;
  root.innerHTML = `
    <div class="edit-head">
      <a class="btn ghost sm" href="#/ssul">${icon('arrow-left', 16)}<span>목록</span></a>
      <span class="grow"></span>
      <button class="btn ghost sm" id="ss-all">${icon('chevrons-up-down', 16)}<span>모두 펼치기</span></button>
      ${shareButton(it)}
      ${bookmarkBtn(it)}
      <a class="btn primary sm" href="#/ssul/${it.id}/edit">${icon('pencil', 16)}<span>편집</span></a>
    </div>
    <article class="ssul-doc card">
      <h1>${esc(d.title || '제목 없는 썰')}</h1>
      <p class="ssul-meta">${icon('calendar', 14)} ${esc(dateOf(it))} ${(d.tags || []).map((t) => `<a class="chip" href="#/ssul?v=tag&tag=${encodeURIComponent(t)}">#${esc(t)}</a>`).join('')}</p>
      ${(d.toggles || []).map((t) => `<details class="ssul-tg" ${t.open ? 'open' : ''}><summary>${esc(t.title || '(소제목 없음)')}</summary><div class="ssul-body">${bodyHtml(t)}</div></details>`).join('') || '<p class="muted">아직 토글이 없어요.</p>'}
    </article>`;
  bindBookmark(root, it);
  bindShareButton(root, it);
  root.querySelector('#ss-all').onclick = (e) => {
    const ds = [...root.querySelectorAll('.ssul-tg')];
    const open = ds.some((x) => !x.open);
    ds.forEach((x) => { x.open = open; });
    e.currentTarget.querySelector('span').textContent = open ? '모두 접기' : '모두 펼치기';
  };
}

// ---------------- 편집 ----------------
export function renderEdit(view, id) {
  const it = get(id);
  if (!it || it.type !== 'ssul') { view.innerHTML = emptyState('scroll-text', '썰을 찾을 수 없어요', ''); return; }
  // 화면 영역(#view)은 계속 재사용되므로, 이벤트는 이번에 만든 안쪽 상자에만 붙임
  const root = document.createElement('div');
  view.replaceChildren(root);
  const save = (patch) => update(it.id, patch, { silent: true });
  const toggles = () => it.data.toggles || [];
  const setToggles = (fn) => update(it.id, (d) => { d.toggles = fn(JSON.parse(JSON.stringify(d.toggles || []))); return d; }, { silent: true });
  const countKey = `ssul:${it.id}`;
  const fullText = () => toggles().map((t) => `${t.title}\n${t.body}`).join('\n');
  startCount(countKey, fullText());
  const track = debounce(() => trackText(countKey, fullText()), 600);

  const card = (t, i, n) => `<div class="ssul-ed card" data-t="${t.id}">
      <div class="se-head">
        <button type="button" class="icon-btn sm" data-fold title="${t.open === false ? '펼치기' : '접기'}" aria-label="접기/펼치기">${icon(t.open === false ? 'chevron-right' : 'chevron-down', 16)}</button>
        <input class="input se-t" value="${esc(t.title || '')}" placeholder="소제목 (예: 1. 첫 만남)" maxlength="120">
        <button type="button" class="icon-btn sm" data-up ${i === 0 ? 'disabled' : ''} title="위로" aria-label="위로">${icon('arrow-up', 15)}</button>
        <button type="button" class="icon-btn sm" data-down ${i === n - 1 ? 'disabled' : ''} title="아래로" aria-label="아래로">${icon('arrow-down', 15)}</button>
        <button type="button" class="icon-btn sm danger" data-del title="토글 삭제" aria-label="토글 삭제">${icon('trash', 15)}</button>
      </div>
      <div class="rich se-rich" ${t.open === false ? 'hidden' : ''}>
        ${richToolsHTML({ html: true })}
        <div class="input rich-area se-b" contenteditable="true" role="textbox" aria-multiline="true" aria-label="썰 내용" data-ph="썰 내용을 붙여넣거나 적어요. 글자를 골라 위 버튼으로 꾸밀 수 있어요.">${bodyHtml(t)}</div>
      </div>
    </div>`;

  const draw = () => {
    const d = it.data;
    root.innerHTML = `
      <div class="edit-head">
        <a class="btn ghost sm" href="#/ssul/${it.id}">${icon('eye', 16)}<span>보기</span></a>
        <span class="type-tag">${icon('scroll-text', 14)} 썰 편집</span>
        <span class="grow"></span>
        <span class="muted small hide-m">자동 저장</span>
        <button class="btn ghost sm danger" id="se-del">${icon('trash', 15)}<span class="hide-m">삭제</span></button>
      </div>
      <div class="ssul-form card">
        <input class="input title-in" id="se-title" value="${esc(d.title || '')}" placeholder="썰 제목" maxlength="120">
        <div class="row-inline"><label class="lbl" for="se-date">${icon('calendar', 14)} 날짜</label><input class="input" type="date" id="se-date" value="${esc(d.date || '')}" style="max-width:190px"></div>
        ${tagInput(it)}
        ${folderPicker(it)}
        ${archiveFields(d)}
      </div>
      <div class="ssul-tools"><span class="muted small">${icon('info', 13)} 토글마다 소제목과 내용을 적어요. 보기 화면에서 눌러서 펼쳐 읽어요.</span><span class="grow"></span>
        <button class="btn ghost sm" id="se-foldall">${icon('chevrons-down-up', 15)}<span>모두 접기</span></button></div>
      <div id="se-list">${toggles().map((t, i, a) => card(t, i, a.length)).join('')}</div>
      <button class="btn ghost w" id="se-add">${icon('plus', 16)}<span>토글 추가</span></button>`;
    bindTags(root, it);
    bindFolderPicker(root, it, draw);
    bindRich(root);
  };

  draw();
  root.addEventListener('input', (e) => {
    if (e.target.id === 'se-title') return save({ title: e.target.value });
    if (e.target.id === 'se-date') return save({ date: e.target.value });
    if (e.target.id === 'se-sum') return save({ summary: e.target.value });
    const c = e.target.closest('[data-t]'); if (!c) return;
    if (e.target.classList.contains('se-t')) {
      setToggles((ts) => ts.map((t) => (t.id === c.dataset.t ? { ...t, title: e.target.value } : t)));
    } else if (e.target.classList.contains('se-b')) {
      const area = e.target;
      const text = area.innerText.replace(/\n{3,}/g, '\n\n').trim();
      const html = cleanRichHtml(area.innerHTML);
      setToggles((ts) => ts.map((t) => (t.id === c.dataset.t ? { ...t, body: text, html } : t)));
    } else return;
    track();
  });
  root.addEventListener('change', (e) => {
    if (e.target.id === 'se-date') save({ date: e.target.value });
    if (e.target.id === 'se-cat') save({ category: e.target.value });
    if (e.target.id === 'se-pin') save({ pinned: e.target.checked });
  });
  root.addEventListener('click', async (e) => {
    if (e.target.closest('#se-add')) {
      const nt = { id: tid(), title: '', body: '', open: true };
      setToggles((ts) => [...ts, nt]); draw();
      root.querySelector(`[data-t="${nt.id}"] .se-t`)?.focus();
      return;
    }
    if (e.target.closest('#se-del')) return deleteItem(it, '#/ssul');
    if (e.target.closest('#se-foldall')) {
      const anyOpen = toggles().some((t) => t.open !== false);
      setToggles((ts) => ts.map((t) => ({ ...t, open: !anyOpen }))); draw();
      return;
    }
    const c = e.target.closest('[data-t]'); if (!c) return;
    const idx = toggles().findIndex((t) => t.id === c.dataset.t);
    if (e.target.closest('[data-fold]')) { setToggles((ts) => { ts[idx].open = ts[idx].open === false; return ts; }); draw(); return; }
    if (e.target.closest('[data-up]') && idx > 0) { setToggles((ts) => { [ts[idx - 1], ts[idx]] = [ts[idx], ts[idx - 1]]; return ts; }); draw(); return; }
    if (e.target.closest('[data-down]') && idx < toggles().length - 1) { setToggles((ts) => { [ts[idx + 1], ts[idx]] = [ts[idx], ts[idx + 1]]; return ts; }); draw(); return; }
    if (e.target.closest('[data-del]')) {
      const t = toggles()[idx];
      if ((t.title || t.body || t.html) && !(await confirmBox('이 토글을 지울까요?', '삭제', true))) return;
      setToggles((ts) => ts.filter((x) => x.id !== t.id)); draw();
    }
  });
  if (!it.data.title) root.querySelector('#se-title').focus();
  return { cleanup: () => trackText(countKey, fullText()) };
}

// 썰 백업 아카이브에서 쓰는 칸 (카테고리 · 목록 맨 위 고정 · 요약)
function archiveFields(d) {
  const cats = settings().data.ssulArchive?.categories || [];
  const open = !!(d.category || d.pinned || d.summary);
  return `<details class="se-arch" ${open ? 'open' : ''}><summary class="lbl">${icon('layout-template', 14)} 아카이브 설정 <span class="muted small">(카테고리 · 고정 · 요약)</span></summary>
    <div class="row-inline"><label class="lbl" for="se-cat" style="margin:0">카테고리</label><select class="input" id="se-cat" style="max-width:220px">
      ${[...cats.map((c) => [c.id, c.name]), ['', '미분류']].map(([v, n]) => `<option value="${esc(v)}" ${(cats.some((c) => c.id === d.category) ? d.category : '') === v ? 'selected' : ''}>${esc(n || '(이름 없음)')}</option>`).join('')}
    </select><a class="btn ghost sm" href="#/ssul/archive/edit">${icon('palette', 14)}<span class="hide-m">카테고리 관리</span></a></div>
    <label class="check"><input type="checkbox" id="se-pin" ${d.pinned ? 'checked' : ''}><span>아카이브 목록 맨 위에 고정</span></label>
    <textarea class="input" id="se-sum" rows="2" maxlength="300" placeholder="요약 (선택) · 아카이브 카드에 보이는 미리보기 문구예요. 비워두면 본문 앞부분이 보여요.">${esc(d.summary || '')}</textarea>
  </details>`;
}

export { timeAgo };
