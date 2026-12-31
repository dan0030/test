// 뷰어 링크 (짧은 공유 링크)
// - 공유하면 그 순간의 '보기용 사본'을 서버에 올리고 https://사이트/#/v/AbCd1234 같은 짧은 주소를 만듦
// - 링크를 아는 사람은 로그인 없이 읽기만 가능. 고친 내용은 '지금 내용으로 업데이트'를 눌러야 반영
// - 보는 쪽은 스크립트가 실행되지 않는 격리된 틀(iframe sandbox) 안에 사본을 그려서 안전
import { store, flush } from './store.js';
import { icon, esc, modal, toast, confirmBox, sanitize, htmlToText } from './ui.js';
import { inlineImages, inlineData } from './images.js';
import { richOrText } from './form.js';

const sb = () => store.sb;
const KIND = { character: 'wiki', world: 'wiki', story: 'story', ssul: 'ssul' };
export const canShare = (it) => !!KIND[it?.type] && !it.room; // 공동작업실 문서는 밖으로 공유하지 않음
export const shareUrl = (id) => `${location.origin}${location.pathname}#/v/${id}`;
const ERR = {
  share_too_big: '사진이 많거나 커서 공유 사본이 4MB를 넘어요. 사진 수를 줄이거나 작은 사진으로 바꿔 주세요.',
  share_limit: '공유 링크는 100개까지 만들 수 있어요. 안 쓰는 링크를 먼저 정리해 주세요.',
  share_space: '공유 사본 공간(30MB)을 다 썼어요. 안 쓰는 링크를 먼저 정리해 주세요.',
  not_found: '아직 서버에 저장되지 않은 문서예요. 잠시 후 다시 시도해 주세요.',
};
const errText = (e) => ERR[Object.keys(ERR).find((k) => `${e?.message || ''}`.includes(k))] || '공유하지 못했어요. 잠시 후 다시 시도해 주세요.';

export function shareButton(it) {
  if (!canShare(it)) return '';
  return `<button class="btn ghost sm" data-share="${it.id}" title="링크가 있는 사람이 읽을 수 있는 뷰어 링크 만들기">${icon('link', 16)}<span>링크 공유</span></button>`;
}
export function bindShareButton(root, it) {
  root.querySelectorAll(`[data-share="${it.id}"]`).forEach((b) => b.addEventListener('click', () => openShareDialog(it)));
}

// ---------------- 보기용 사본 만들기 ----------------
const paraHtml = (s) => esc(s || '').replace(/\n/g, '<br>');
async function buildSnapshot(it) {
  const d = it.data;
  const kind = KIND[it.type];
  let title = d.title || '';
  let html = '';
  if (kind === 'wiki') {
    if (!window.NWR || !d.nw) throw new Error('위키 문서를 한 번 열어 저장한 뒤 공유해 주세요.');
    const m = await inlineData(JSON.parse(JSON.stringify(d.nw)));
    html = window.NWR.exportFragment(m, { docId: `s${it.id.slice(0, 6)}`, styleTag: true, script: false }).html;
    html = await inlineImages(html);
    title = title || window.NWR.plainText(d.nw.title || '');
  } else if (kind === 'story') {
    const chs = (d.chapters || []).filter((c) => htmlToText(c.html || '').trim() || /<img/i.test(c.html || ''));
    html = `<article class="o-story"><h1>${esc(title || '제목 없음')}</h1>${d.summary ? `<p class="o-sum">${paraHtml(d.summary)}</p>` : ''}
      ${chs.map((c) => `<section><h2>${esc(c.title || '')}</h2>${sanitize(c.html || '')}</section>`).join('<hr>')}</article>`;
    html = await inlineImages(html);
  } else if (kind === 'ssul') {
    html = `<article class="o-ssul"><h1>${esc(title || '제목 없는 썰')}</h1>
      <p class="o-meta">${esc(d.date || '')} ${(d.tags || []).map((t) => `<span class="o-tag">#${esc(t)}</span>`).join(' ')}</p>
      ${(d.toggles || []).map((t) => `<details ${t.open === false ? '' : 'open'}><summary>${esc(t.title || '(소제목 없음)')}</summary><div class="o-body">${richOrText(t.html, t.body)}</div></details>`).join('')}</article>`;
    html = await inlineImages(html);
  }
  return { kind, title: title.slice(0, 200), html };
}

// ---------------- 공유 창 ----------------
async function myShare(itemId) {
  const { data, error } = await sb().rpc('my_shares');
  if (error) throw error;
  return (data || []).find((s) => s.item_id === itemId) || null;
}

export async function openShareDialog(it) {
  if (store.mode !== 'cloud') {
    return modal({ title: '링크 공유', body: `<p>뷰어 링크는 <b>로그인한 계정</b>에서만 만들 수 있어요. 체험 모드 기록은 이 브라우저에만 있어서 다른 사람이 볼 수 없어요.</p>`, actions: [{ label: '확인', cls: 'primary', value: () => true }] });
  }
  let cur = null;
  try { cur = await myShare(it.id); } catch { return toast('공유 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.', 'error'); }
  const vaultNote = store.vault ? `<li><b>보안 금고를 쓰고 있어요.</b> 공유 사본은 링크를 연 사람이 읽을 수 있어야 해서 <b>암호화되지 않은 상태</b>로 올라가요.</li>` : '';
  const body = cur
    ? `<p>${icon('circle-check', 15)} 이 문서는 지금 공유 중이에요.</p>
       <div class="share-link"><input class="input" id="sh-url" readonly value="${esc(shareUrl(cur.id))}"><button class="btn primary" id="sh-copy">${icon('copy', 16)}<span>복사</span></button></div>
       <p class="muted small">조회 ${cur.views}회 · 마지막 업데이트 ${new Date(cur.updated_at).toLocaleString('ko-KR')}</p>
       <p class="muted small">문서를 고친 뒤에는 <b>지금 내용으로 업데이트</b>를 눌러야 링크에 반영돼요.</p>`
    : `<p>링크를 아는 사람이 <b>로그인 없이 읽기만</b> 할 수 있는 짧은 주소를 만들어요.</p>
       <ul class="small share-notes">
         <li>지금 문서 내용(사진 포함)의 <b>사본</b>이 올라가요. 원본이나 다른 기록은 보이지 않아요.</li>
         <li>나중에 고친 내용은 <b>업데이트</b>를 눌러야 링크에 반영돼요.</li>
         <li>링크를 받은 사람이 다시 퍼뜨릴 수 있어요. 공개되면 곤란한 내용은 공유하지 마세요.</li>
         <li>언제든 <b>공유 중지</b>를 누르거나 문서를 지우면 링크가 바로 닫혀요.</li>
         ${vaultNote}
       </ul>`;
  await modal({
    title: `링크 공유 · ${it.data.title || '제목 없음'}`,
    body,
    actions: cur
      ? [{ label: '공유 중지', cls: 'ghost danger', icon: 'link-2-off', value: async () => {
          if (!(await confirmBox('공유를 멈출까요? 지금 링크는 더 이상 열리지 않아요.', '공유 중지', true))) return false;
          const { error } = await sb().rpc('share_delete', { p_item: it.id });
          toast(error ? '공유를 멈추지 못했어요.' : '공유를 멈췄어요', error ? 'error' : 'ok');
          return true;
        } },
        { label: '지금 내용으로 업데이트', cls: 'primary', icon: 'refresh-cw', value: async (w) => { const id = await publish(it, w); return !!id; } }]
      : [{ label: '취소', cls: 'ghost', value: () => null },
        { label: '링크 만들기', cls: 'primary', icon: 'link', value: async (w) => {
          const id = await publish(it, w);
          if (!id) return false;
          copyText(shareUrl(id), '링크를 만들고 복사했어요');
          setTimeout(() => openShareDialog(it), 50);
          return true;
        } }],
    onOpen: (w) => {
      const c = w.querySelector('#sh-copy');
      if (c) c.onclick = () => copyText(w.querySelector('#sh-url').value, '링크를 복사했어요');
    },
  });
}

async function publish(it, w) {
  const btns = w?.querySelectorAll('.modal-foot .btn');
  btns?.forEach((b) => { b.disabled = true; });
  try {
    toast('공유 사본을 만드는 중… (사진도 함께 담아요)');
    await flush();
    const snap = await buildSnapshot(it);
    if (new Blob([snap.html]).size > 4 * 1024 * 1024) { toast(ERR.share_too_big, 'error'); return null; }
    const { data, error } = await sb().rpc('share_upsert', { p_item: it.id, p_kind: snap.kind, p_title: snap.title, p_html: snap.html });
    if (error) { toast(errText(error), 'error'); return null; }
    toast('공유 사본을 올렸어요', 'ok');
    return data;
  } catch (e) {
    toast(e?.message && !/fetch|network/i.test(e.message) ? e.message : '공유하지 못했어요. 잠시 후 다시 시도해 주세요.', 'error');
    return null;
  } finally { btns?.forEach((b) => { b.disabled = false; }); }
}

async function copyText(t, msg) {
  try { await navigator.clipboard.writeText(t); toast(msg, 'ok'); } catch { prompt('복사해서 쓰세요', t); }
}

// ---------------- 설정: 내가 공유한 링크 ----------------
export function sharesCardHTML() {
  if (store.mode !== 'cloud') return '';
  return `<section class="card set" id="shares-set"><h3>${icon('link', 18)} 공유한 뷰어 링크</h3>
    <p class="muted small">링크를 아는 사람이 로그인 없이 읽을 수 있는 문서들이에요. 공유를 멈추면 그 링크는 바로 닫혀요.</p>
    <div id="shares-list" class="muted small">불러오는 중…</div></section>`;
}
export async function bindSharesCard(root) {
  const box = root.querySelector('#shares-list'); if (!box) return;
  const draw = async () => {
    const { data, error } = await sb().rpc('my_shares');
    if (error) { box.textContent = '불러오지 못했어요.'; return; }
    if (!data?.length) { box.textContent = '아직 공유한 문서가 없어요. 위키·연성·썰 화면의 "링크 공유"로 만들 수 있어요.'; return; }
    box.classList.remove('muted', 'small');
    box.innerHTML = `<ul class="share-rows">${data.map((s) => `<li><div><b>${esc(s.title || '제목 없음')}</b><span class="muted small">조회 ${s.views}회 · ${new Date(s.updated_at).toLocaleDateString('ko-KR')}</span></div>
      <button class="icon-btn sm" data-scopy="${s.id}" title="링크 복사" aria-label="링크 복사">${icon('copy', 15)}</button>
      <button class="icon-btn sm danger" data-sdel="${s.item_id}" title="공유 중지" aria-label="공유 중지">${icon('link-2-off', 15)}</button></li>`).join('')}</ul>`;
  };
  box.addEventListener('click', async (e) => {
    const c = e.target.closest('[data-scopy]'); if (c) return copyText(shareUrl(c.dataset.scopy), '링크를 복사했어요');
    const d = e.target.closest('[data-sdel]');
    if (d && await confirmBox('이 문서의 공유를 멈출까요? 링크가 더 이상 열리지 않아요.', '공유 중지', true)) {
      const { error } = await sb().rpc('share_delete', { p_item: d.dataset.sdel });
      toast(error ? '공유를 멈추지 못했어요.' : '공유를 멈췄어요', error ? 'error' : 'ok');
      draw();
    }
  });
  draw();
}

// ---------------- 뷰어 (#/v/아이디) — 로그인 없이 ----------------
const FRAME_CSS = `html{color-scheme:light}body{margin:0;padding:22px clamp(14px,4vw,34px) 40px;background:#fff;color:#24242c;
  font-family:'Pretendard','Noto Sans KR','Apple SD Gothic Neo','Malgun Gothic',sans-serif;line-height:1.8;word-break:keep-all;overflow-wrap:anywhere}
  img,video{max-width:100%;height:auto}table{max-width:100%}a{color:#5b47d8}
  .o-story,.o-ssul{max-width:760px;margin:0 auto}.o-story h1,.o-ssul h1{font-size:1.6em;line-height:1.35;margin:.2em 0 .6em}
  .o-story h2{font-size:1.15em;margin:1.6em 0 .6em;text-align:center}.o-story section{font-family:'Noto Serif KR','Nanum Myeongjo',serif;font-size:1.05em;line-height:2}
  .o-story hr{border:0;border-top:1px solid #eee;margin:2.2em auto;width:40%}.o-sum{color:#777}
  .o-meta{color:#777;font-size:.9em}.o-tag{background:#f1eefc;color:#5b47d8;border-radius:99px;padding:1px 8px;margin-right:2px}
  .o-ssul details{border:1px solid #e6e3ef;border-radius:12px;margin:10px 0;overflow:hidden}
  .o-ssul summary{cursor:pointer;padding:12px 16px;font-weight:700;background:#faf9fd}.o-ssul .o-body{padding:14px 16px}.o-body :is(ul,ol){margin:.3em 0 .8em;padding-left:1.6em}.o-body :is(ul,ol) :is(ul,ol){margin:0}
  @media (max-width:640px){body .nw-doc .nw-fnpop{position:absolute!important;left:0!important;right:0!important;top:100%!important;bottom:auto!important;margin:4px 0 0!important;box-shadow:0 6px 20px rgba(16,20,24,.18)}}`;

// 문서 안 링크(#…)를 틀 자신의 주소(about:srcdoc#…)로 바꿈.
// 그대로 두면 브라우저가 '사이트 주소#…'로 해석해, 틀 안에 문서 대신 빈 사이트 화면이 열림.
function localizeAnchors(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.querySelectorAll('a[href^="#"]').forEach((a) => a.setAttribute('href', `about:srcdoc${a.getAttribute('href')}`));
  return doc.body.innerHTML;
}

// 각주 말풍선·문서 안 이동. 틀 안에서는 스크립트가 돌지 않으므로 바깥(이 페이지)에서 처리
// (이 처리가 안 되는 브라우저에서도 말풍선은 CSS로 열리고, 이동은 위에서 바꾼 주소로 동작)
function bindFrameNotes(fr, doc) {
  // 틀은 문서 전체 높이라 fixed = 문서 기준 좌표. 표 칸처럼 좁은 곳에서도 잘리지 않게 번호 바로 아래에 놓음
  const place = (wrap) => {
    const pop = wrap.querySelector('.nw-fnpop');
    if (!pop) return null;
    const set = (k, v) => pop.style.setProperty(k, v, 'important');
    const W = doc.documentElement.clientWidth;
    const H = fr.clientHeight;
    set('position', 'fixed'); set('right', 'auto'); set('bottom', 'auto'); set('margin', '0'); set('left', '0'); set('top', '0');
    set('width', 'max-content'); set('max-width', `${Math.min(340, W - 24)}px`);
    const shown = pop.style.display;
    pop.style.display = 'block';
    const r = wrap.getBoundingClientRect();
    const w = pop.offsetWidth; const h = pop.offsetHeight;
    pop.style.display = shown;
    set('left', `${Math.max(12, Math.min(r.left + r.width / 2 - w / 2, W - w - 12))}px`);
    set('top', `${r.bottom + h + 8 > H && r.top - h > 0 ? r.top - h : r.bottom}px`);
    return pop;
  };
  const onEnter = (e) => { const w = e.target.closest?.('.nw-fnwrap'); if (w && !e.target.closest('.nw-fnpop')) place(w); };
  doc.addEventListener('mouseover', onEnter);
  doc.addEventListener('focusin', onEnter);
  doc.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="about:srcdoc#"]');
    const wrap = e.target.closest?.('.nw-fnwrap');
    if (wrap && !e.target.closest('.nw-fnpop')) { // 각주 번호: 말풍선으로 보여줌
      e.preventDefault();
      wrap.focus({ preventScroll: true });
      const pop = place(wrap);
      // 화면 아래로 잘리면 보일 만큼만 내림
      const over = pop ? fr.getBoundingClientRect().top + pop.getBoundingClientRect().bottom + 12 - window.innerHeight : 0;
      if (over > 0) window.scrollBy({ top: over, behavior: 'smooth' });
      return;
    }
    if (!a) return;
    e.preventDefault();
    let key = a.getAttribute('href').slice('about:srcdoc#'.length);
    try { key = decodeURIComponent(key); } catch { /* 그대로 사용 */ }
    const target = key && doc.getElementById(key);
    if (!target) return;
    doc.activeElement?.blur?.(); // 열려 있던 말풍선 닫기
    for (let n = target; n; n = n.parentElement) if (n.tagName === 'DETAILS') n.open = true;
    fr.style.height = `${Math.max(200, doc.documentElement.scrollHeight)}px`; // 펼친 만큼 먼저 늘려야 끝까지 이동함
    const t = target.getBoundingClientRect();
    const y = window.scrollY + fr.getBoundingClientRect().top + t.top;
    window.scrollTo({ top: Math.max(0, y - Math.max(80, (window.innerHeight - t.height) / 2)), behavior: 'smooth' });
  });
}

export async function renderViewer(root, id, client) {
  root.innerHTML = `<div class="viewer-wrap"><div class="center-box"><div class="spinner"></div></div></div>`;
  let data = null;
  try {
    const { data: d, error } = await client.rpc('get_share', { p_id: id });
    if (error) throw error;
    data = d;
  } catch { /* 아래에서 안내 */ }
  const home = `${location.origin}${location.pathname}#/`;
  if (!data || !data.html) {
    root.innerHTML = `<div class="viewer-wrap"><div class="center-box">${icon('link-2-off', 40)}<h2>열 수 없는 링크예요</h2><p class="muted">주소가 잘못됐거나, 공유한 사람이 공유를 멈췄어요.</p><a class="btn primary" href="${esc(home)}">O-note로 가기</a></div></div>`;
    return;
  }
  document.title = `${data.title || '공유 문서'} · O-note 뷰어`;
  root.innerHTML = `<div class="viewer-wrap">
    <header class="viewer-top"><a class="viewer-brand" href="${esc(home)}">${icon('book-open', 18)} <b>O-note</b> <span class="muted">뷰어</span></a>
      <span class="muted small">이용자가 공유한 문서 · ${new Date(data.updated_at).toLocaleDateString('ko-KR')} 업데이트</span></header>
    <iframe class="viewer-frame" title="${esc(data.title || '공유 문서')}" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>
    <p class="viewer-foot muted small">${icon('shield-check', 13)} 읽기 전용 사본이에요. 내용은 공유한 사람의 책임이며, O-note는 이 문서의 원본이나 작성자 정보를 공개하지 않아요.</p>
  </div>`;
  const fr = root.querySelector('.viewer-frame');
  fr.srcdoc = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${FRAME_CSS}</style></head><body>${localizeAnchors(data.html)}</body></html>`;
  const fit = () => { try { const doc = fr.contentDocument; if (doc?.body) fr.style.height = `${Math.max(200, doc.documentElement.scrollHeight)}px`; } catch { /* noop */ } };
  fr.addEventListener('load', () => {
    fit();
    try {
      const doc = fr.contentDocument;
      bindFrameNotes(fr, doc);
      doc.addEventListener('toggle', fit, true);
      new ResizeObserver(fit).observe(doc.body);
      doc.querySelectorAll('img').forEach((im) => im.addEventListener('load', fit));
      // 문서 밖으로 가는 링크는 새 창으로
      doc.querySelectorAll('a[href]').forEach((a) => { if (!a.getAttribute('href').startsWith('about:srcdoc#')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } });
    } catch { /* noop */ }
  });
  window.addEventListener('resize', fit);
}
