// TRPG 탭 (지금은 모든 이용자에게 무료 — 서버 site_config.trpg_free. 끄면 아래 코드·이용권 방식으로 돌아감)
// - 캐릭터 폴더와 별개로 TRPG 자료만 모아두는 곳: 시나리오 모음 / TRPG 자료 모음 / 플레이 로그 모음
// - 포스타입·투비컨티뉴드에서 산 코드를 입력하면 열림. 설정에서 메뉴에 안 보이게 숨길 수 있음
// - 기록(글)은 기본 공간과 따로 TRPG 전용 20MB, 사진은 기본 사진 공간을 함께 씀 (서버에서 강제)
// - 코드 확인·이용 기간은 서버 함수(redeem_trpg_code · my_trpg)가 처리. 화면은 표시만 함
// - 체험 모드에서는 미리보기 코드로 열어볼 수 있음 (이 브라우저에만 저장)
import { store, all, get, create, update, remove, settings, updateSettings, retryTrpg } from '../store.js';
import { icon, esc, emptyState, modal, toast, confirmBox, pickFile, imgAttrs, bgAttrs, fmtDate, sanitize } from '../ui.js';
import { saveImage } from '../images.js';
import { pageHead } from '../common.js';
import { CONFIG } from '../config.js';
import { msgBody, scopeCss, storeHtml, collectCss } from '../logfmt.js';

export const PREVIEW_CODE = 'TRPG-PREVIEW-2026';
const LOCAL_LIMITS = { db: 20 * 1024 * 1024 }; // 서버 한도(onote_limits)와 같게
const T = { scn: 'trpg-scn', res: 'trpg-res', log: 'trpg-log' };
export const isTrpgType = (t) => typeof t === 'string' && t.startsWith('trpg-');
const RULES = ['CoC 7판', 'CoC 6판', '인세인', '에모크로아', '마다미스', '네크로니카', '더블크로스', '기타'];
const RES_KINDS = [
  ['css', 'code', '텍스트 꾸밈 CSS', '롤20 채팅·핸드아웃용 꾸밈 코드'],
  ['stand', 'contact', '스탠딩', '코코포리아용 캐릭터 스탠딩 이미지'],
  ['map', 'map-pin', '맵시트', '탐사 맵·배경 이미지'],
  ['handout', 'file-text', '핸드아웃', '시나리오별 핸드아웃'],
];

// ---------------- 이용 상태 ----------------
const cloud = () => store.mode === 'cloud';
let srv = null; // 서버의 내 이용권 · 사용량 (my_trpg)
export async function loadState() {
  if (!cloud()) return null;
  const { data, error } = await store.sb.rpc('my_trpg');
  srv = error ? { active: false, licensed: false, error: true } : data;
  return srv;
}
export const available = () => true;
// 지금은 모든 이용자에게 무료 (서버 site_config.trpg_free). 서버 값을 아직 못 받았어도 무료로 보고 열어 둠
export const isFree = () => (cloud() ? (srv ? srv.free !== false : true) : true);
export function trpgState() {
  const t = settings().data.trpg || {};
  if (!cloud()) return { unlocked: isFree() || !!t.unlocked, hidden: !!t.hidden, at: t.at || '', expired: false, until: null, permanent: isFree(), preview: true, free: isFree() };
  const s = srv || {};
  if (isFree()) return { unlocked: true, hidden: !!t.hidden, at: s.since || '', expired: false, until: null, permanent: true, preview: false, free: true };
  return { unlocked: !!s.active, hidden: !!t.hidden, at: s.since || '', expired: !!s.licensed && !s.active, until: s.until || null, permanent: !!s.active && !s.until, preview: false, free: false };
}
// 기간이 끝나 읽기만 되는 상태
const readOnly = () => cloud() && !trpgState().unlocked;
function guardWrite() {
  if (!readOnly()) return true;
  toast('이용 기간이 끝나 새로 쓰거나 고칠 수 없어요. 코드를 다시 등록하면 이어서 쓸 수 있어요.', 'error');
  return false;
}
const navChanged = () => document.dispatchEvent(new Event('onote-nav'));
export function setHidden(on) { updateSettings((d) => { d.trpg = { ...(d.trpg || {}), hidden: !!on }; }); navChanged(); }

const REDEEM_ERR = {
  code_invalid: '올바르지 않거나, 사용 기한이 지났거나, 이미 다 쓰인 코드예요.',
  code_used_by_me: '이 계정에서 이미 등록한 코드예요.',
  already_permanent: '이미 영구 이용권이 있어요. 코드를 더 등록하지 않아도 돼요.',
  too_many: '잘못된 코드를 너무 많이 입력했어요. 1시간 뒤에 다시 시도해 주세요.',
};
const untilText = (u) => (u ? `${new Date(u).toLocaleDateString('ko-KR')}까지` : '영구');
export async function redeem(raw) {
  const code = String(raw || '').toUpperCase().replace(/\s+/g, '');
  if (!code) { toast('코드를 입력해주세요', 'error'); return false; }
  if (!cloud()) {
    if (code !== PREVIEW_CODE) { toast('체험 모드에서는 미리보기 코드만 쓸 수 있어요. 산 코드는 로그인한 뒤 등록해 주세요.', 'error'); return false; }
    updateSettings((d) => { d.trpg = { ...(d.trpg || {}), unlocked: true, hidden: false, at: new Date().toISOString() }; });
    navChanged();
    toast('TRPG 탭이 열렸어요! (미리보기)', 'ok');
    return true;
  }
  const { data, error } = await store.sb.rpc('redeem_trpg_code', { p_code: code });
  if (error) {
    const k = Object.keys(REDEEM_ERR).find((x) => `${error.message}`.includes(x));
    toast(k ? REDEEM_ERR[k] : '코드를 등록하지 못했어요. 잠시 후 다시 시도해 주세요.', 'error');
    return false;
  }
  await loadState();
  updateSettings((d) => { d.trpg = { ...(d.trpg || {}), hidden: false }; });
  retryTrpg();
  navChanged();
  toast(`TRPG 탭이 열렸어요! 이용 기간: ${untilText(data?.until)}`, 'ok');
  return true;
}
export function lockAgain() { updateSettings((d) => { d.trpg = { ...(d.trpg || {}), unlocked: false }; }); navChanged(); }

// 메뉴 항목 (main.js 좌측 메뉴에서 사용)
export function navGroup() {
  const st = trpgState();
  if (st.hidden) return null;
  if (!st.unlocked && !st.expired) return { h: '#/trpg', ic: 'dices', n: 'TRPG', d: '코드로 열기', lock: true };
  return { key: 'trpg', h: '#/trpg', ic: 'dices', n: 'TRPG', d: st.expired ? '이용 기간 끝남 · 읽기만 가능' : '시나리오 · 자료 · 플레이 로그', kids: [
    ['#/trpg/scenarios', 'book-marked', '시나리오 모음', ''],
    ['#/trpg/res', 'archive', 'TRPG 자료 모음', ''],
    ['#/trpg/logs', 'message-circle', '플레이 로그', ''],
  ] };
}

// ---------------- 공통 ----------------
const items = (t) => all(t);
const bytes = (it) => new Blob([JSON.stringify(it.data)]).size;
const localBytes = () => [...items(T.scn), ...items(T.res), ...items(T.log)].reduce((s, it) => s + bytes(it), 0);
// { db, dbLimit } — 로그인 계정은 서버 값(압축 후 실제 크기), 체험 모드는 대략 값
function usage() {
  if (cloud() && srv && !srv.error) return { db: +srv.db_bytes || 0, dbLimit: +srv.db_limit || LOCAL_LIMITS.db };
  return { db: localBytes(), dbLimit: LOCAL_LIMITS.db };
}
const usedText = () => { const u = usage(); return `${size(u.db)} / ${mb(u.dbLimit)}MB`; };
const mb = (b) => (b / 1048576).toFixed(b < 10485760 ? 1 : 0);
const size = (b) => (b < 1048576 ? `${Math.max(b ? 1 : 0, Math.round(b / 1024))}KB` : `${mb(b)}MB`);
const trpgImage = (f, kind) => saveImage(f, kind); // 사진은 기본 사진 공간을 함께 씀
const httpUrl = (raw) => {
  let s = String(raw || '').trim(); if (!s) return '';
  if (!/^[a-z][\w+.-]*:/i.test(s)) s = `https://${s}`;
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : ''; } catch { return ''; }
};
const siteOf = (url) => {
  let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  if (/posty\.pe|postype\.com/.test(h)) return '포스타입';
  if (/(^|\.)x\.com$|twitter\.com/.test(h)) return 'X(트위터)';
  if (/booth\.pm/.test(h)) return 'BOOTH';
  if (/tobecontinued|2bcontinued/.test(h)) return '투비컨티뉴드';
  return h;
};
const splitList = (s) => String(s || '').split(/[,，、\n]/).map((x) => x.trim()).filter(Boolean);
const datalist = (id, list) => `<datalist id="${id}">${[...new Set(list)].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
const scnTitles = () => items(T.scn).map((s) => s.data.title).filter(Boolean);
function pickFiles(accept) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = true;
    i.onchange = () => resolve([...i.files]);
    i.click();
  });
}
const readText = (file) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsText(file); });
async function sha(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const unlockedLogs = new Set(); // 이번에 비밀번호를 푼 로그 (새로고침하면 다시 잠김)

function shell(root, tab, right = '') {
  const u = usage();
  const pct = Math.min(100, u.db / u.dbLimit * 100);
  const st = trpgState();
  root.classList.toggle('trpg-ro', readOnly());
  root.innerHTML = `
    ${pageHead('dices', 'TRPG', '캐릭터 폴더와 따로, TRPG 시나리오·자료·플레이 로그만 모아두는 곳이에요.', right)}
    ${st.expired ? `<div class="warn-box trpg-exp">${icon('clock', 15)} 이용 기간이 끝났어요. 자료는 그대로 보관돼 있고 읽거나 지울 수는 있어요. <a href="#/settings">설정</a>에서 코드를 다시 등록하면 이어서 쓸 수 있어요.</div>` : ''}
    <div class="trpg-space" title="TRPG 기록은 기본 저장 공간과 따로, 사진은 기본 사진 공간을 함께 써요">
      ${icon('hard-drive', 15)}<span>TRPG 기록 공간 <b>${usedText()}</b></span>
      <i class="bar"><i style="width:${pct.toFixed(1)}%"></i></i><span class="muted small">기본 저장 공간과 따로 계산돼요${st.unlocked && !st.preview && !st.free ? ` · 이용 기간 ${untilText(st.until)}` : ''}${st.preview ? ' · 체험 모드(이 브라우저에만 저장)' : ''}</span>
    </div>
    <div class="tabs">
      <a class="tab ${tab === 'scenarios' ? 'on' : ''}" href="#/trpg/scenarios">${icon('book-marked', 16)} 시나리오 모음 <span class="muted">${items(T.scn).length || ''}</span></a>
      <a class="tab ${tab === 'res' ? 'on' : ''}" href="#/trpg/res">${icon('archive', 16)} TRPG 자료 모음 <span class="muted">${items(T.res).length || ''}</span></a>
      <a class="tab ${tab === 'logs' ? 'on' : ''}" href="#/trpg/logs">${icon('message-circle', 16)} 플레이 로그 <span class="muted">${items(T.log).length || ''}</span></a>
    </div>
    <div id="trpg-body"></div>`;
  return root.querySelector('#trpg-body');
}

// ---------------- 진입 ----------------
export async function renderTrpg(root, parts, q) {
  root.classList.remove('trpg-ro');
  if (cloud() && !srv) { root.innerHTML = '<div class="center-box"><div class="spinner"></div></div>'; await loadState(); if (!location.hash.startsWith('#/trpg')) return; }
  const st = trpgState();
  if (!st.unlocked && !st.expired) return renderLocked(root);
  const sub = parts[1] || 'scenarios';
  if (sub === 'log') return renderLog(root, parts[2]);
  if (sub === 'series') return renderSeries(root, decodeURIComponent(parts[2] || ''));
  if (sub === 'res') return renderRes(root, q);
  if (sub === 'logs') return renderLogs(root, q);
  return renderScenarios(root, q);
}

// ---------------- 잠금 화면 (코드 입력) ----------------
const shops = () => (CONFIG.TRPG_SHOP || []).filter((s) => httpUrl(s.url));
function renderLocked(root) {
  const sh = shops();
  root.innerHTML = `
    <section class="trpg-lock card">
      <div class="tl-badge">${icon('dices', 34)}</div>
      <span class="chip warn">${icon('lock', 12)} 유료 기능</span>
      <h1>TRPG 탭</h1>
      <p class="muted">캐릭터 폴더와 따로, TRPG 시나리오·세션 자료·플레이 로그를 한곳에 정리해요.</p>
      ${CONFIG.TRPG_PRICE ? `<p class="tl-price">${icon('tag', 15)} ${esc(CONFIG.TRPG_PRICE)}</p>` : ''}
      <div class="tl-feats">
        <div>${icon('book-marked', 22)}<b>시나리오 모음</b><span>가고 싶은 시나리오 링크를 썸네일·룰·인원·장르·플레이타임 태그와 함께 모아요. 플레이 횟수와 로그 바로가기도 보여요.</span></div>
        <div>${icon('archive', 22)}<b>TRPG 자료 모음</b><span>롤20 텍스트 꾸밈 CSS, 코코포리아 스탠딩, 맵시트, 시나리오별 핸드아웃을 정리해요.</span></div>
        <div>${icon('message-circle', 22)}<b>플레이 로그</b><span>롤20·코코포리아에서 뽑은 로그 파일을 그대로 올려요. 룰별 분류, 시리즈로 이어 보기, 비공개·비밀번호, 후기까지.</span></div>
      </div>
      <p class="muted small">${icon('hard-drive', 13)} TRPG 기록(글)은 기본 저장 공간과 따로 ${mb(LOCAL_LIMITS.db)}MB를 더 쓸 수 있고, 사진은 기본 사진 공간을 함께 써요.</p>
      <div class="tl-code">
        <label class="lbl" for="tc">구매한 코드 입력</label>
        <div class="tl-row"><input class="input code-in" id="tc" placeholder="TRPG-XXXXXXXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40"><button class="btn primary" id="tc-go">${icon('key-round', 16)}<span>열기</span></button></div>
        ${cloud() ? '<p class="muted small">코드는 지금 로그인한 계정에 등록돼요. 기간형 코드를 이어서 등록하면 남은 기간 뒤에 더해져요.</p>'
    : `<p class="tip-box">${icon('flask-conical', 16)}<span><b>체험 모드</b>에서는 미리보기 코드 <code>${PREVIEW_CODE}</code>로 둘러볼 수 있어요. 산 코드는 로그인한 뒤 등록해 주세요.</span></p>`}
      </div>
      ${sh.length ? `<div class="btn-row center-row">${sh.map((s) => `<a class="btn ghost" href="${esc(httpUrl(s.url))}" target="_blank" rel="noopener noreferrer">${icon('link', 16)}<span>${esc(s.name)}에서 코드 사기</span></a>`).join('')}</div>` : '<p class="muted small">코드 판매 페이지는 곧 열려요.</p>'}
      <p class="muted small">필요 없으면 <a href="#/settings">설정</a>에서 메뉴의 TRPG 탭을 숨길 수 있어요.</p>
    </section>`;
  const go = async () => { const b = root.querySelector('#tc-go'); b.disabled = true; const ok = await redeem(root.querySelector('#tc').value); b.disabled = false; if (ok) location.hash = '#/trpg/scenarios'; };
  root.querySelector('#tc-go').onclick = go;
  root.querySelector('#tc').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) go(); });
}

// 설정 화면 카드
export function settingsCardHTML() {
  const st = trpgState();
  if (st.free) {
    return `<section class="card set" id="trpg-set">
    <h3>${icon('dices', 18)} TRPG 탭 <span class="chip ok">무료</span></h3>
    <p class="muted small">시나리오·TRPG 자료·플레이 로그를 따로 모으는 탭이에요. 지금은 <b>모든 이용자가 코드 없이</b> 쓸 수 있어요. TRPG 기록(글)은 기본 저장 공간과 따로 <b>${mb(LOCAL_LIMITS.db)}MB</b>를 쓰고, 사진은 기본 사진 공간을 함께 써요.${st.preview ? ' 체험 모드에서는 이 브라우저에만 저장돼요.' : ''}</p>
    <p><span class="chip ok">${icon('circle-check', 12)} 사용 중</span> <span class="muted small">TRPG 기록 공간 ${usedText()}</span></p>
    <label class="check"><input type="checkbox" id="ts-show" ${st.hidden ? '' : 'checked'}><span>메뉴에 TRPG 탭 보이기 <span class="muted small">(끄면 메뉴에서 사라지고, 기존 기능만 깔끔하게 쓸 수 있어요. 자료는 지워지지 않아요.)</span></span></label>
  </section>`;
  }
  const status = st.unlocked
    ? `<span class="chip ok">${icon('circle-check', 12)} 사용 중</span> <span class="muted small">${st.preview ? '체험 모드 미리보기' : `이용 기간 ${untilText(st.until)}`} · TRPG 기록 공간 ${usedText()}</span>`
    : st.expired ? `<span class="chip warn">${icon('clock', 12)} 이용 기간 끝남</span> <span class="muted small">${st.until ? `${new Date(st.until).toLocaleDateString('ko-KR')}에 끝났어요. ` : ''}자료는 그대로 있어요.</span>`
      : `<span class="chip">${icon('lock', 12)} 잠김</span>`;
  return `<section class="card set" id="trpg-set">
    <h3>${icon('dices', 18)} TRPG 탭 <span class="chip warn">유료</span></h3>
    <p class="muted small">시나리오·TRPG 자료·플레이 로그를 따로 모으는 유료 탭이에요. 포스타입·투비컨티뉴드에서 산 코드로 열어요. TRPG 기록(글)은 기본 저장 공간과 따로 <b>${mb(LOCAL_LIMITS.db)}MB</b>를 쓰고, 사진은 기본 사진 공간을 함께 써요.</p>
    <p>${status}</p>
    ${st.unlocked && st.permanent ? '' : `<div class="tl-row"><input class="input code-in" id="ts-code" placeholder="${st.unlocked ? '기간을 늘리는 코드 입력' : '구매한 코드 입력'}" autocomplete="off" maxlength="40"><button class="btn primary" id="ts-go">${icon('key-round', 16)}<span>등록</span></button></div>`}
    ${st.preview && !st.unlocked ? `<p class="muted small">체험 모드 미리보기 코드: <code>${PREVIEW_CODE}</code></p>` : ''}
    <label class="check"><input type="checkbox" id="ts-show" ${st.hidden ? '' : 'checked'}><span>메뉴에 TRPG 탭 보이기 <span class="muted small">(끄면 메뉴에서 사라지고, 기존 기능만 깔끔하게 쓸 수 있어요. 자료는 지워지지 않아요.)</span></span></label>
    ${st.unlocked && st.preview ? `<div class="btn-row"><button class="btn ghost sm" id="ts-relock">${icon('lock', 15)}<span>잠금 화면 다시 보기 (미리보기)</span></button></div>` : ''}
  </section>`;
}
export function bindSettingsCard(root, rerender) {
  const box = root.querySelector('#trpg-set'); if (!box) return;
  if (cloud() && !srv) loadState().then(() => { if (root.isConnected && location.hash.startsWith('#/settings')) rerender(); });
  box.querySelector('#ts-show').onchange = (e) => { setHidden(!e.target.checked); toast(e.target.checked ? '메뉴에 TRPG 탭을 보여줘요' : '메뉴에서 TRPG 탭을 숨겼어요', 'ok'); };
  const go = box.querySelector('#ts-go');
  if (go) go.onclick = async () => { go.disabled = true; const ok = await redeem(box.querySelector('#ts-code').value); go.disabled = false; if (ok) rerender(); };
  const rl = box.querySelector('#ts-relock');
  if (rl) rl.onclick = () => { lockAgain(); rerender(); };
}

// ================= 시나리오 모음 =================
const playsOf = (scn) => {
  const logs = items(T.log).filter((l) => l.data.scenarioId === scn.id);
  const sessions = new Set(logs.map((l) => (l.data.series?.name ? `s:${l.data.series.name}` : l.id)));
  return { logs, count: sessions.size + (+scn.data.extraPlays || 0) };
};

function scnCard(s) {
  const d = s.data;
  const { logs, count } = playsOf(s);
  const tags = [d.rule && ['dices', d.rule], d.players && ['users', d.players], d.genre && ['shapes', d.genre], d.time && ['clock', d.time]].filter(Boolean);
  return `<article class="card scn-card" data-scn="${s.id}">
    ${d.thumb ? `<div class="thumb" ${bgAttrs(d.thumb)}></div>` : `<div class="thumb ph">${icon('book-marked', 30)}</div>`}
    <span class="scn-st ${d.status === 'played' ? 'played' : ''}">${d.status === 'played' ? '플레이함' : '가고 싶어요'}</span>
    <div class="scn-body">
      <h4>${esc(d.title || '제목 없음')}</h4>
      ${d.writer ? `<p class="muted small">${icon('feather', 12)} ${esc(d.writer)}</p>` : ''}
      <div class="scn-tags">${tags.map(([ic, v]) => `<span class="chip">${icon(ic, 11)} ${esc(v)}</span>`).join('')}${(d.tags || []).map((t) => `<span class="chip ghost">#${esc(t)}</span>`).join('')}</div>
      <div class="scn-foot">
        <span class="plays">${icon('rotate-ccw', 14)} 플레이 <b>${count}</b>회</span>
        <span class="grow"></span>
        ${d.url ? `<a class="btn ghost sm" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" title="${esc(d.url)}">${icon('link', 14)}<span>${esc(siteOf(d.url) || '링크')}</span></a>` : ''}
        <a class="btn ${logs.length ? 'primary' : 'ghost'} sm" href="#/trpg/logs?scn=${s.id}">${icon('message-circle', 14)}<span>로그 ${logs.length}</span></a>
      </div>
    </div>
  </article>`;
}

function renderScenarios(root, q) {
  const body = shell(root, 'scenarios');
  const st = q.get('st') || 'all';
  const rule = q.get('rule') || '';
  const s = (q.get('q') || '').toLowerCase();
  let list = items(T.scn);
  const rules = [...new Set(list.map((x) => x.data.rule).filter(Boolean))];
  if (st !== 'all') list = list.filter((x) => (st === 'played' ? x.data.status === 'played' : x.data.status !== 'played'));
  if (rule) list = list.filter((x) => x.data.rule === rule);
  if (s) list = list.filter((x) => JSON.stringify([x.data.title, x.data.writer, x.data.genre, x.data.tags]).toLowerCase().includes(s));
  const qs = (k, v) => { const p = new URLSearchParams(q); v ? p.set(k, v) : p.delete(k); return `#/trpg/scenarios?${p}`; };
  body.innerHTML = `
    <div class="toolbar-row">
      <button class="btn primary w" id="scn-add">${icon('plus', 16)}<span>시나리오 추가</span></button>
      <div class="seg">${[['all', '전체'], ['wish', '가고 싶어요'], ['played', '플레이함']].map(([k, n]) => `<a class="seg-a ${st === k ? 'on' : ''}" href="${qs('st', k === 'all' ? '' : k)}">${n}</a>`).join('')}</div>
      <span class="grow"></span>
      <form class="mini-search" id="scn-s">${icon('search', 15)}<input name="q" placeholder="제목·라이터·태그" value="${esc(q.get('q') || '')}"></form>
    </div>
    ${rules.length ? `<div class="filter-row">${icon('funnel', 15)}<a class="fchip ${!rule ? 'on' : ''}" href="${qs('rule', '')}">모든 룰</a>${rules.map((r) => `<a class="fchip ${rule === r ? 'on' : ''}" href="${qs('rule', r)}">${esc(r)}</a>`).join('')}</div>` : ''}
    ${list.length ? `<div class="scn-grid">${list.map(scnCard).join('')}</div>`
    : emptyState('book-marked', items(T.scn).length ? '조건에 맞는 시나리오가 없어요' : '아직 모은 시나리오가 없어요', '가고 싶은 시나리오의 포스타입·트위터 링크를 모아보세요.', items(T.scn).length ? '' : sampleBtn())}`;
  body.querySelector('#scn-add').onclick = async () => { if (await editScenario()) renderScenarios(root, q); };
  body.querySelector('#scn-s').onsubmit = (e) => { e.preventDefault(); location.hash = qs('q', e.target.q.value.trim()); };
  body.querySelectorAll('.scn-card').forEach((c) => c.addEventListener('click', async (e) => {
    if (e.target.closest('a')) return;
    if (await editScenario(get(c.dataset.scn))) renderScenarios(root, q);
  }));
  bindSample(body, () => renderScenarios(root, q));
}

async function editScenario(it) {
  if (!guardWrite()) return false;
  const d = it?.data || { status: 'wish' };
  let thumb = d.thumb || '';
  const res = await modal({
    title: it ? '시나리오 수정' : '시나리오 추가',
    wide: false,
    body: `
      <label class="lbl" for="sc-url">${icon('link', 14)} 시나리오 링크 (포스타입·트위터 등)</label><input class="input" id="sc-url" value="${esc(d.url || '')}" placeholder="https://posty.pe/…">
      <label class="lbl" for="sc-t">제목</label><input class="input" id="sc-t" value="${esc(d.title || '')}" maxlength="80" placeholder="시나리오 제목">
      <div class="sc-thumb">
        <div class="thumb ${thumb ? '' : 'ph'}" id="sc-tp" ${thumb ? bgAttrs(thumb) : ''}>${thumb ? '' : icon('image', 26)}</div>
        <div><b class="small">썸네일</b><div class="btn-row"><button type="button" class="btn ghost sm" id="sc-up">${icon('upload', 14)}<span>올리기</span></button><button type="button" class="btn ghost sm" id="sc-iu">${icon('link-2', 14)}<span>이미지 주소</span></button><button type="button" class="btn ghost sm" id="sc-clr">${icon('x', 14)}</button></div></div>
      </div>
      <div class="row2">
        <div><label class="lbl" for="sc-w">라이터</label><input class="input" id="sc-w" value="${esc(d.writer || '')}" maxlength="40"></div>
        <div><label class="lbl" for="sc-r">룰</label><input class="input" id="sc-r" list="sc-rules" value="${esc(d.rule || '')}" maxlength="30" placeholder="CoC 7판">${datalist('sc-rules', [...RULES, ...items(T.scn).map((x) => x.data.rule).filter(Boolean)])}</div>
      </div>
      <div class="row3">
        <div><label class="lbl" for="sc-p">인원</label><input class="input" id="sc-p" value="${esc(d.players || '')}" maxlength="20" placeholder="KPC 1 + PC 1"></div>
        <div><label class="lbl" for="sc-g">장르</label><input class="input" id="sc-g" value="${esc(d.genre || '')}" maxlength="20" placeholder="현대 · 호러"></div>
        <div><label class="lbl" for="sc-tm">예상 플레이타임</label><input class="input" id="sc-tm" value="${esc(d.time || '')}" maxlength="20" placeholder="텍스트 4~5시간"></div>
      </div>
      <label class="lbl" for="sc-tags">태그 (쉼표로 구분)</label><input class="input" id="sc-tags" value="${esc((d.tags || []).join(', '))}" placeholder="로스트 위험, 타이만, 엔딩 분기">
      <div class="row2">
        <div><label class="lbl">상태</label><div class="seg full" id="sc-st"><button type="button" data-v="wish" class="${d.status !== 'played' ? 'on' : ''}">가고 싶어요</button><button type="button" data-v="played" class="${d.status === 'played' ? 'on' : ''}">플레이함</button></div></div>
        <div><label class="lbl" for="sc-x">로그 없이 플레이한 횟수</label><input class="input" id="sc-x" type="number" min="0" max="99" value="${+d.extraPlays || 0}"></div>
      </div>
      <p class="muted small">${icon('info', 12)} 플레이 횟수 = 이 시나리오에 연결한 플레이 로그(시리즈는 1회) + 위 숫자</p>
      <label class="lbl" for="sc-m">메모</label><textarea class="input" id="sc-m" rows="2" placeholder="같이 갈 사람, 준비물 등">${esc(d.memo || '')}</textarea>`,
    actions: [
      ...(it ? [{ label: '삭제', cls: 'ghost danger', icon: 'trash', value: async () => { if (await confirmBox(`'${d.title}' 시나리오를 삭제할까요? 연결된 로그는 지워지지 않아요.`, '삭제', true)) { remove(it.id); return 'del'; } return false; } }] : []),
      { label: '취소', cls: 'ghost', value: () => null },
      { label: '저장', cls: 'primary', icon: 'check', value: (w) => {
        const v = (id) => w.querySelector(id).value.trim();
        const url = httpUrl(v('#sc-url'));
        if (v('#sc-url') && !url) { toast('링크 주소를 다시 확인해주세요', 'error'); return false; }
        const title = v('#sc-t');
        if (!title) { toast('제목을 입력해주세요', 'error'); return false; }
        return { title, url, thumb, writer: v('#sc-w'), rule: v('#sc-r'), players: v('#sc-p'), genre: v('#sc-g'), time: v('#sc-tm'), tags: splitList(v('#sc-tags')), status: w.querySelector('#sc-st .on').dataset.v, extraPlays: Math.max(0, Math.min(99, +v('#sc-x') || 0)), memo: v('#sc-m') };
      } },
    ],
    onOpen: (w) => {
      const prev = () => { const p = w.querySelector('#sc-tp'); p.outerHTML = `<div class="thumb ${thumb ? '' : 'ph'}" id="sc-tp" ${thumb ? bgAttrs(thumb) : ''}>${thumb ? '' : icon('image', 26)}</div>`; };
      w.querySelector('#sc-up').onclick = async () => { const f = await pickFile('image/*'); if (!f) return; try { thumb = await trpgImage(f, 'cover'); prev(); } catch (e) { toast(e.message, 'error'); } };
      w.querySelector('#sc-iu').onclick = async () => {
        const u = await modal({ title: '이미지 주소', body: '<input class="input" id="iu" placeholder="https://…">', actions: [{ label: '확인', cls: 'primary', value: (x) => httpUrl(x.querySelector('#iu').value) || false }] });
        if (u) { thumb = u.replace(/^http:/, 'https:'); prev(); }
      };
      w.querySelector('#sc-clr').onclick = () => { thumb = ''; prev(); };
      w.querySelector('#sc-st').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; w.querySelectorAll('#sc-st button').forEach((x) => x.classList.toggle('on', x === b)); });
      // 링크를 붙여넣으면 제목이 비어 있을 때 주소에서 힌트
      w.querySelector('#sc-url').addEventListener('change', (e) => { const t = w.querySelector('#sc-t'); if (!t.value && /posty|postype|x\.com|twitter/.test(e.target.value)) t.placeholder = `${siteOf(httpUrl(e.target.value))} 시나리오 제목`; });
    },
  });
  if (!res) return false;
  if (res === 'del') { toast('삭제했어요', 'ok'); return true; }
  if (it) update(it.id, res); else create(T.scn, res);
  toast('저장했어요', 'ok');
  return true;
}

// ================= TRPG 자료 모음 =================
function renderRes(root, q) {
  const body = shell(root, 'res');
  const kind = q.get('k') || 'css';
  const cat = q.get('cat') || '';
  const kinds = RES_KINDS.map(([k, ic, n]) => [k, ic, n, items(T.res).filter((r) => r.data.kind === k).length]);
  const list = items(T.res).filter((r) => r.data.kind === kind);
  const meta = RES_KINDS.find((x) => x[0] === kind);
  body.innerHTML = `
    <div class="res-kinds">${kinds.map(([k, ic, n, c]) => `<a class="res-k ${k === kind ? 'on' : ''}" href="#/trpg/res?k=${k}">${icon(ic, 18)}<b>${n}</b><span>${c}</span></a>`).join('')}</div>
    <div class="toolbar-row"><button class="btn primary w" id="res-add">${icon('plus', 16)}<span>${kind === 'stand' ? '스탠딩 올리기 (여러 장)' : kind === 'map' ? '맵시트 올리기 (여러 장)' : `${meta[2]} 추가`}</span></button><span class="muted small">${esc(meta[3])}</span></div>
    <div id="res-list"></div>`;
  const box = body.querySelector('#res-list');
  const redraw = () => renderRes(root, q);
  if (!list.length) box.innerHTML = emptyState(meta[1], `${meta[2]}이(가) 아직 없어요`, meta[3], items(T.res).length ? '' : sampleBtn());
  else if (kind === 'css') box.innerHTML = `<div class="css-list">${list.map(cssCard).join('')}</div>`;
  else if (kind === 'stand') box.innerHTML = standGroups(list);
  else if (kind === 'map') box.innerHTML = `<div class="map-grid">${list.map(mapCard).join('')}</div>`;
  else box.innerHTML = handoutGroups(list, cat);
  body.querySelector('#res-add').onclick = async () => {
    if (kind === 'stand') { if (await addStands()) redraw(); return; }
    if (kind === 'map') { if (await addMaps()) redraw(); return; }
    if (await editRes(null, kind)) redraw();
  };
  box.addEventListener('click', async (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { const it = get(cp.dataset.copy); try { await navigator.clipboard.writeText(it.data.code || ''); toast('코드를 복사했어요', 'ok'); } catch { toast('복사하지 못했어요', 'error'); } return; }
    const sec = e.target.closest('[data-reveal]');
    if (sec) { sec.classList.add('shown'); return; }
    const ed = e.target.closest('[data-res]');
    if (ed && !e.target.closest('a')) { if (await editRes(get(ed.dataset.res), kind)) redraw(); }
  });
  bindSample(body, redraw);
}

function cssCard(r) {
  const d = r.data;
  const looksHtml = /<\w+[\s>]/.test(d.code || '');
  return `<article class="card css-card">
    <div class="cc-head"><h4>${esc(d.title || '제목 없음')}</h4>${(d.tags || []).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}<span class="grow"></span>
      <button class="btn ghost sm" data-copy="${r.id}">${icon('clipboard-copy', 14)}<span>복사</span></button><button class="icon-btn sm" data-res="${r.id}" title="수정">${icon('pencil', 14)}</button></div>
    ${looksHtml ? `<div class="cc-prev">${sanitize(d.code)}</div>` : ''}
    <pre class="cc-code">${esc(d.code || '')}</pre>
    ${d.note ? `<p class="muted small">${esc(d.note)}</p>` : ''}
  </article>`;
}
function standGroups(list) {
  const by = new Map();
  list.forEach((r) => { const k = r.data.char || '이름 없음'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
  return [...by].map(([name, rs]) => `<section class="stand-grp"><h3 class="sec-h">${icon('contact', 16)} ${esc(name)} <span class="muted small">${rs.length}장</span></h3>
    <div class="stand-grid">${rs.sort((a, b) => (a.data.title || '').localeCompare(b.data.title || '')).map((r) => `<figure class="stand" data-res="${r.id}"><div class="checker"><img ${imgAttrs(r.data.image)} alt="" loading="lazy"></div><figcaption>${esc(r.data.title || '기본')}</figcaption></figure>`).join('')}</div></section>`).join('');
}
function mapCard(r) {
  const d = r.data;
  return `<figure class="card map-card" data-res="${r.id}"><img ${imgAttrs(d.image)} alt="" loading="lazy"><figcaption><b>${esc(d.title || '맵')}</b>${d.scenario ? `<span class="chip">${icon('book-marked', 11)} ${esc(d.scenario)}</span>` : ''}</figcaption></figure>`;
}
function handoutGroups(list, cat) {
  const cats = [...new Set(list.map((r) => r.data.scenario || '분류 없음'))];
  const shown = cat ? list.filter((r) => (r.data.scenario || '분류 없음') === cat) : list;
  const by = new Map();
  shown.forEach((r) => { const k = r.data.scenario || '분류 없음'; if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
  return `<div class="filter-row">${icon('book-marked', 15)}<a class="fchip ${!cat ? 'on' : ''}" href="#/trpg/res?k=handout">모든 시나리오</a>${cats.map((c) => `<a class="fchip ${cat === c ? 'on' : ''}" href="#/trpg/res?k=handout&cat=${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}</div>
    ${[...by].map(([name, rs]) => `<section class="ho-grp"><h3 class="sec-h">${icon('folder', 16)} ${esc(name)} <span class="muted small">${rs.length}장</span></h3>
      <div class="ho-grid">${rs.map((r) => `<article class="card ho" data-res="${r.id}">
        <div class="ho-top">${r.data.target ? `<span class="chip">${esc(r.data.target)}</span>` : ''}<b>${esc(r.data.title || '핸드아웃')}</b>${r.data.secret ? `<span class="chip warn">${icon('eye-off', 11)} 비밀</span>` : ''}</div>
        <div class="ho-body ${r.data.secret ? 'secret' : ''}" ${r.data.secret ? 'data-reveal' : ''}>${r.data.image ? `<img ${imgAttrs(r.data.image)} alt="">` : ''}<p>${esc(r.data.text || '').replace(/\n/g, '<br>')}</p>${r.data.secret ? `<span class="reveal">${icon('eye', 14)} 눌러서 보기</span>` : ''}</div>
      </article>`).join('')}</div></section>`).join('')}`;
}

async function editRes(it, kind) {
  if (!guardWrite()) return false;
  const d = it?.data || { kind };
  const k = d.kind || kind;
  let image = d.image || '';
  const imgRow = `<div class="sc-thumb"><div class="thumb ${image ? '' : 'ph'}" id="rs-ip" ${image ? bgAttrs(image) : ''}>${image ? '' : icon('image', 24)}</div><div class="btn-row"><button type="button" class="btn ghost sm" id="rs-up">${icon('upload', 14)}<span>이미지 ${image ? '바꾸기' : '올리기'}</span></button>${k === 'handout' ? `<button type="button" class="btn ghost sm" id="rs-clr">${icon('x', 14)}</button>` : ''}</div></div>`;
  const fields = {
    css: `<label class="lbl" for="rs-t">이름</label><input class="input" id="rs-t" value="${esc(d.title || '')}" maxlength="60" placeholder="예: 핸드아웃 상자 (어두운 테마)">
      <label class="lbl" for="rs-c">코드</label><textarea class="input code" id="rs-c" rows="9" spellcheck="false" placeholder="&lt;div style=&quot;…&quot;&gt;…&lt;/div&gt; 또는 CSS">${esc(d.code || '')}</textarea>
      <label class="lbl" for="rs-tags">분류 (쉼표로 구분)</label><input class="input" id="rs-tags" value="${esc((d.tags || []).join(', '))}" placeholder="핸드아웃, 채팅, 다이스">
      <label class="lbl" for="rs-n">메모</label><input class="input" id="rs-n" value="${esc(d.note || '')}" maxlength="120" placeholder="/desc 매크로에 붙여넣기 등">`,
    stand: `${imgRow}<div class="row2"><div><label class="lbl" for="rs-ch">캐릭터</label><input class="input" id="rs-ch" value="${esc(d.char || '')}" maxlength="40"></div><div><label class="lbl" for="rs-t">표정·차분</label><input class="input" id="rs-t" value="${esc(d.title || '')}" maxlength="40" placeholder="기본, 웃음, 부상…"></div></div>`,
    map: `${imgRow}<label class="lbl" for="rs-t">이름</label><input class="input" id="rs-t" value="${esc(d.title || '')}" maxlength="60"><label class="lbl" for="rs-sc">시나리오</label><input class="input" id="rs-sc" list="rs-scl" value="${esc(d.scenario || '')}" maxlength="80">${datalist('rs-scl', scnTitles())}`,
    handout: `<label class="lbl" for="rs-sc">시나리오 (분류)</label><input class="input" id="rs-sc" list="rs-scl" value="${esc(d.scenario || '')}" maxlength="80" placeholder="시나리오 모음에서 고르거나 직접 입력">${datalist('rs-scl', [...scnTitles(), ...items(T.res).map((r) => r.data.scenario).filter(Boolean)])}
      <div class="row2"><div><label class="lbl" for="rs-t">제목</label><input class="input" id="rs-t" value="${esc(d.title || '')}" maxlength="60" placeholder="HO1"></div><div><label class="lbl" for="rs-tg">대상</label><input class="input" id="rs-tg" value="${esc(d.target || '')}" maxlength="30" placeholder="PC1 / KPC / 공통"></div></div>
      <label class="lbl" for="rs-x">내용</label><textarea class="input" id="rs-x" rows="5">${esc(d.text || '')}</textarea>${imgRow}
      <label class="check"><input type="checkbox" id="rs-sec" ${d.secret ? 'checked' : ''}><span>비밀 핸드아웃 <span class="muted small">(목록에서 흐리게 가려두고, 눌러야 보여요)</span></span></label>`,
  };
  const res = await modal({
    title: `${RES_KINDS.find((x) => x[0] === k)[2]} ${it ? '수정' : '추가'}`,
    body: fields[k],
    actions: [
      ...(it ? [{ label: '삭제', cls: 'ghost danger', icon: 'trash', value: async () => { if (await confirmBox('이 자료를 삭제할까요?', '삭제', true)) { remove(it.id); return 'del'; } return false; } }] : []),
      { label: '취소', cls: 'ghost', value: () => null },
      { label: '저장', cls: 'primary', icon: 'check', value: (w) => {
        const v = (id) => w.querySelector(id)?.value.trim() || '';
        const out = { kind: k, title: v('#rs-t') };
        if (k === 'css') { out.code = w.querySelector('#rs-c').value; out.tags = splitList(v('#rs-tags')); out.note = v('#rs-n'); if (!out.code.trim()) { toast('코드를 넣어주세요', 'error'); return false; } }
        if (k === 'stand') out.char = v('#rs-ch');
        if (k === 'map' || k === 'handout') out.scenario = v('#rs-sc');
        if (k === 'handout') { out.target = v('#rs-tg'); out.text = w.querySelector('#rs-x').value; out.secret = w.querySelector('#rs-sec').checked; }
        if (k !== 'css') out.image = image;
        if ((k === 'stand' || k === 'map') && !image) { toast('이미지를 올려주세요', 'error'); return false; }
        return out;
      } },
    ],
    onOpen: (w) => {
      const prev = () => { w.querySelector('#rs-ip').outerHTML = `<div class="thumb ${image ? '' : 'ph'}" id="rs-ip" ${image ? bgAttrs(image) : ''}>${image ? '' : icon('image', 24)}</div>`; };
      const up = w.querySelector('#rs-up');
      if (up) up.onclick = async () => { const f = await pickFile('image/*'); if (!f) return; try { image = await trpgImage(f, k === 'stand' ? 'profile' : 'content'); prev(); } catch (e) { toast(e.message, 'error'); } };
      const clr = w.querySelector('#rs-clr');
      if (clr) clr.onclick = () => { image = ''; prev(); };
    },
  });
  if (!res) return false;
  if (res === 'del') { toast('삭제했어요', 'ok'); return true; }
  if (it) update(it.id, res); else create(T.res, res);
  toast('저장했어요', 'ok');
  return true;
}

// 스탠딩·맵시트: 여러 장을 한 번에 (파일 이름이 표정/맵 이름이 됨)
async function addStands() {
  if (!guardWrite()) return false;
  const files = await pickFiles('image/*');
  if (!files.length) return false;
  const name = await modal({ title: `스탠딩 ${files.length}장 올리기`, body: `<label class="lbl" for="sn">캐릭터 이름</label><input class="input" id="sn" list="snl" maxlength="40">${datalist('snl', items(T.res).filter((r) => r.data.kind === 'stand').map((r) => r.data.char))}<p class="muted small">파일 이름이 표정 이름이 돼요 (예: 웃음.png → 웃음). 배경이 투명한 PNG도 그대로 보여요.</p>`, actions: [{ label: '올리기', cls: 'primary', icon: 'upload', value: (w) => w.querySelector('#sn').value.trim() || (toast('캐릭터 이름을 입력해주세요', 'error'), false) }] });
  if (!name) return false;
  return bulk(files, (f, image) => create(T.res, { kind: 'stand', char: name, title: f.name.replace(/\.[^.]+$/, ''), image }), 'profile');
}
async function addMaps() {
  if (!guardWrite()) return false;
  const files = await pickFiles('image/*');
  if (!files.length) return false;
  return bulk(files, (f, image) => create(T.res, { kind: 'map', title: f.name.replace(/\.[^.]+$/, ''), image, scenario: '' }), 'content');
}
async function bulk(files, make, kind) {
  let ok = 0;
  for (const f of files) { try { make(f, await trpgImage(f, kind)); ok++; } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); } }
  if (ok) toast(`${ok}장 올렸어요`, 'ok');
  return ok > 0;
}

// ================= 플레이 로그 =================
// ---- 로그 파일 읽기: 코코포리아(HTML) · 롤20(채팅 기록 HTML) · 그 밖의 텍스트 ----
// '누가 · 무엇을 말했는지'를 뽑고, 꾸밈(HTML·CSS·이미지)은 정리해서 함께 보관 → 볼 때 적용된 모습으로 (logfmt.js)
// 스크립트·이벤트 속성 등 위험한 것은 읽을 때와 볼 때 두 번 걸러냄
const DICE_RE = /^(\/r(oll)?\s|CCB?<?=|CC\(|SCCB|\d*[dD]\d+|SAN|choice|RES\(|x\d+\s)|[＞>]\s*(成功|失敗|성공|실패|스페셜|펌블|크리티컬|\d+)/;
const lineText = (el) => {
  const c = el.cloneNode(true);
  c.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  return c.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
};
export function parseLog(text) {
  const out = { source: 'text', msgs: [] };
  // 온전한 HTML 문서일 때만 HTML 로 읽음. 텍스트 로그 속 <span style…> 같은 꾸밈 코드는 그대로 두고 볼 때 적용
  if (/<(!doctype|html|body|head)\b/i.test(text) || /<div[^>]*class="[^"]*\bmessage\b/i.test(text) || /<p[^>]*>\s*<span/i.test(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    doc.querySelectorAll('script,noscript,template,iframe,object,embed').forEach((x) => x.remove());
    const css = collectCss(doc);
    if (css.trim()) out.css = css;
    doc.querySelectorAll('style').forEach((x) => x.remove());
    const r20 = doc.querySelectorAll('div.message');
    if (r20.length) {
      out.source = 'roll20';
      let who = '';
      r20.forEach((m) => {
        const by = m.querySelector('.by');
        if (by) who = by.textContent.replace(/:\s*$/, '').trim();
        const c = m.cloneNode(true);
        c.querySelectorAll('.by,.tstamp,.avatar,.spacer,.formula,.clear').forEach((x) => x.remove());
        const roll = m.classList.contains('rollresult');
        let t = roll ? `${(m.querySelector('.formula')?.textContent || '').replace(/^rolling\s*/i, '').trim()} → ${c.textContent.replace(/\s+/g, ' ').trim()}` : lineText(c);
        if (!t || /^→\s*$/.test(t)) return;
        t = t.replace(/\s+→\s+/, ' → ');
        const k = roll ? 'roll' : m.classList.contains('desc') ? 'desc' : m.classList.contains('emote') ? 'emote' : 'say';
        const h = roll ? '' : storeHtml(c);
        out.msgs.push({ n: k === 'desc' ? '' : who, t, k, tab: '', ...(h ? { h } : {}) });
      });
      return out;
    }
    const ps = [...doc.querySelectorAll('body p')].filter((p) => p.querySelectorAll(':scope > span').length >= 2);
    if (ps.length) {
      out.source = 'cocofolia';
      ps.forEach((p) => {
        const sp = p.querySelectorAll(':scope > span');
        const tab = sp.length >= 3 ? sp[0].textContent.replace(/[[\]\s]/g, '') : '';
        const n = (sp.length >= 3 ? sp[1] : sp[0]).textContent.trim();
        const t = lineText(sp[sp.length - 1]);
        const color = (p.getAttribute('style') || '').match(/color:\s*(#[0-9a-f]{3,8})/i)?.[1] || '';
        const h = storeHtml(sp[sp.length - 1]);
        if (t) out.msgs.push({ n, t, c: color, tab, k: DICE_RE.test(t) ? 'roll' : 'say', ...(h ? { h } : {}) });
      });
      return out;
    }
    text = lineText(doc.body);
  }
  text.split(/\r?\n/).forEach((line) => {
    const l = line.trim(); if (!l) return;
    const m = l.match(/^(?:\[(.+?)\]\s*)?([^:：<>]{1,30})\s*[:：]\s*(.+)$/);
    if (m) out.msgs.push({ n: m[2].trim(), t: m[3], tab: m[1] || '', k: DICE_RE.test(m[3]) ? 'roll' : 'say' });
    else if (out.msgs.length && !/^\[/.test(l)) out.msgs.push({ n: '', t: l, k: 'desc', tab: '' });
  });
  return out;
}
const SRC = { cocofolia: '코코포리아', roll20: '롤20', text: '텍스트' };
const speakers = (msgs) => [...new Set(msgs.filter((m) => m.n && m.k !== 'desc').map((m) => m.n))];

function logCard(l) {
  const d = l.data;
  const locked = !!d.pwHash;
  return `<a class="card log-card" href="#/trpg/log/${l.id}">
    <div class="lc-top">${d.rule ? `<span class="chip">${icon('dices', 11)} ${esc(d.rule)}</span>` : ''}${d.series?.name ? `<span class="chip ser">${icon('layers', 11)} ${esc(d.series.name)} ${d.series.no ? `${esc(d.series.no)}화` : ''}</span>` : ''}
      ${d.private ? `<span class="chip">${icon('eye-off', 11)} 비공개</span>` : ''}${locked ? `<span class="chip warn">${icon('lock', 11)} 비밀번호</span>` : ''}<span class="grow"></span><span class="muted small">${esc(d.date || '')}</span></div>
    <h4>${esc(d.title || '제목 없음')}</h4>
    <dl class="lc-meta">
      ${d.writer ? `<dt>라이터</dt><dd>${esc(d.writer)}</dd>` : ''}
      ${d.kp ? `<dt>KP</dt><dd>${esc(d.kp)}</dd>` : ''}
      ${(d.pl || []).length ? `<dt>PL</dt><dd>${esc(d.pl.join(', '))}</dd>` : ''}
      ${(d.chars || []).length ? `<dt>캐릭터</dt><dd>${esc(d.chars.join(', '))}</dd>` : ''}
    </dl>
    <div class="lc-foot"><span class="muted small">${icon('message-circle', 12)} ${locked ? '잠김' : `${(d.msgs || []).length}줄`} · ${SRC[d.source] || '직접 입력'}</span>${d.review ? `<span class="muted small">${icon('pen-line', 12)} 후기 있음</span>` : ''}</div>
  </a>`;
}

function renderLogs(root, q) {
  const body = shell(root, 'logs');
  const view = q.get('v') || 'list';
  const rule = q.get('rule') || '';
  const scn = q.get('scn') || '';
  const showPriv = q.get('priv') === '1';
  let list = items(T.log);
  const privN = list.filter((l) => l.data.private).length;
  const rules = [...new Set(list.map((l) => l.data.rule).filter(Boolean))];
  if (!showPriv) list = list.filter((l) => !l.data.private);
  if (rule) list = list.filter((l) => l.data.rule === rule);
  if (scn) list = list.filter((l) => l.data.scenarioId === scn);
  list.sort((a, b) => (b.data.date || '').localeCompare(a.data.date || '') || (+a.data.series?.no || 0) - (+b.data.series?.no || 0));
  const qs = (k, v) => { const p = new URLSearchParams(q); v ? p.set(k, v) : p.delete(k); return `#/trpg/logs?${p}`; };
  const scnIt = scn && get(scn);
  let inner;
  if (!list.length) inner = emptyState('message-circle', items(T.log).length ? '조건에 맞는 로그가 없어요' : '아직 올린 플레이 로그가 없어요', '롤20·코코포리아에서 내보낸 로그 파일(.html)을 그대로 올려보세요.', items(T.log).length ? '' : sampleBtn());
  else if (view === 'series') {
    const by = new Map(); const solo = [];
    list.forEach((l) => { const n = l.data.series?.name; if (!n) return solo.push(l); if (!by.has(n)) by.set(n, []); by.get(n).push(l); });
    inner = `${[...by].map(([n, ls]) => { ls.sort((a, b) => (+a.data.series.no || 0) - (+b.data.series.no || 0)); const f = ls[0].data; return `<section class="card series">
      <div class="se-head">${icon('layers', 20)}<div><h4>${esc(n)}</h4><p class="muted small">${esc(f.rule || '')} · ${ls.length}편 · ${esc(ls[0].data.date || '')} ~ ${esc(ls[ls.length - 1].data.date || '')}</p></div><span class="grow"></span><a class="btn primary sm" href="#/trpg/series/${encodeURIComponent(n)}">${icon('book-open-text', 14)}<span>이어서 보기</span></a></div>
      <ol class="se-list">${ls.map((l) => `<li><a href="#/trpg/log/${l.id}"><b>${esc(l.data.series.no || '')}화</b> ${esc(l.data.title)}</a>${l.data.pwHash ? icon('lock', 12) : ''}<span class="muted small">${esc(l.data.date || '')}</span></li>`).join('')}</ol></section>`; }).join('')}
      ${solo.length ? `<h3 class="sec-h">${icon('message-circle', 16)} 단편 로그</h3><div class="log-grid">${solo.map(logCard).join('')}</div>` : ''}`;
  } else inner = `<div class="log-grid">${list.map(logCard).join('')}</div>`;
  body.innerHTML = `
    <div class="toolbar-row">
      <button class="btn primary w" id="lg-up">${icon('file-up', 16)}<span>로그 파일 올리기</span></button>
      <button class="btn ghost w" id="lg-new">${icon('plus', 16)}<span>직접 쓰기</span></button>
      <span class="grow"></span>
      <div class="seg"><a class="seg-a ${view === 'list' ? 'on' : ''}" href="${qs('v', '')}">${icon('list', 14)} 전체</a><a class="seg-a ${view === 'series' ? 'on' : ''}" href="${qs('v', 'series')}">${icon('layers', 14)} 시리즈별</a></div>
    </div>
    ${scnIt ? `<div class="tip-box">${icon('book-marked', 16)}<span><b>${esc(scnIt.data.title)}</b> 시나리오의 로그만 보고 있어요. <a href="${qs('scn', '')}">전체 보기</a></span></div>` : ''}
    <div class="filter-row">${icon('dices', 15)}<a class="fchip ${!rule ? 'on' : ''}" href="${qs('rule', '')}">모든 룰</a>${rules.map((r) => `<a class="fchip ${rule === r ? 'on' : ''}" href="${qs('rule', r)}">${esc(r)} <span class="muted">${items(T.log).filter((l) => l.data.rule === r).length}</span></a>`).join('')}
      ${privN ? `<span class="grow"></span><a class="fchip ${showPriv ? 'on' : ''}" href="${qs('priv', showPriv ? '' : '1')}">${icon(showPriv ? 'eye' : 'eye-off', 13)} 비공개 ${privN}개 ${showPriv ? '숨기기' : '보기'}</a>` : ''}</div>
    ${inner}`;
  body.querySelector('#lg-up').onclick = async () => {
    const files = await pickFiles('.html,.htm,.txt,text/html,text/plain');
    if (!files.length) return;
    for (const f of files) {
      let parsed;
      try { parsed = parseLog(await readText(f)); } catch { toast(`${f.name}을(를) 읽지 못했어요`, 'error'); continue; }
      if (!parsed.msgs.length) { toast(`${f.name}에서 대화를 찾지 못했어요`, 'error'); continue; }
      const id = await editLog(null, { ...parsed, file: f.name, title: f.name.replace(/\.[^.]+$/, ''), date: new Date(f.lastModified).toISOString().slice(0, 10), scenarioId: scn || '' });
      if (id && files.length === 1) { location.hash = `#/trpg/log/${id}`; return; }
    }
    renderLogs(root, q);
  };
  body.querySelector('#lg-new').onclick = async () => { const id = await editLog(null, { source: '', msgs: [], scenarioId: scn || '' }); if (id) location.hash = `#/trpg/log/${id}`; };
  bindSample(body, () => renderLogs(root, q));
}

// 로그 정보 입력 창 (새로 올릴 때 / 수정할 때)
async function editLog(it, seed = {}) {
  if (!guardWrite()) return null;
  const d = it ? it.data : seed;
  const sp = speakers(d.msgs || []);
  const scns = items(T.scn);
  const res = await modal({
    title: it ? '로그 정보 수정' : '플레이 로그 정보',
    wide: true,
    body: `
      ${!it && d.source ? `<p class="tip-box">${icon('circle-check', 16)}<span><b>${esc(seed.file || '')}</b> · ${SRC[d.source]} 로그로 읽었어요. 대화 ${d.msgs.length}줄, 등장 이름 ${sp.length}개.</span></p>` : ''}
      <div class="row2">
        <div><label class="lbl" for="lg-t">로그 제목</label><input class="input" id="lg-t" value="${esc(d.title || '')}" maxlength="80"></div>
        <div><label class="lbl" for="lg-s">시나리오</label><select class="input" id="lg-s"><option value="">(시나리오 모음에서 고르기)</option>${scns.map((s) => `<option value="${s.id}" ${d.scenarioId === s.id ? 'selected' : ''}>${esc(s.data.title)}</option>`).join('')}</select></div>
      </div>
      <div class="row3">
        <div><label class="lbl" for="lg-w">라이터</label><input class="input" id="lg-w" value="${esc(d.writer || '')}" maxlength="40"></div>
        <div><label class="lbl" for="lg-r">룰</label><input class="input" id="lg-r" list="lg-rules" value="${esc(d.rule || '')}" maxlength="30">${datalist('lg-rules', [...RULES, ...items(T.log).map((l) => l.data.rule).filter(Boolean)])}</div>
        <div><label class="lbl" for="lg-d">플레이 날짜</label><input class="input" id="lg-d" type="date" value="${esc(d.date || '')}"></div>
      </div>
      <div class="row3">
        <div><label class="lbl" for="lg-kp">KP (GM)</label><input class="input" id="lg-kp" value="${esc(d.kp || '')}" maxlength="40"></div>
        <div><label class="lbl" for="lg-pl">PL (쉼표로 구분)</label><input class="input" id="lg-pl" value="${esc((d.pl || []).join(', '))}"></div>
        <div><label class="lbl" for="lg-ch">참여 캐릭터 (쉼표로 구분)</label><input class="input" id="lg-ch" value="${esc((d.chars || []).join(', '))}"></div>
      </div>
      ${sp.length ? `<p class="muted small">${icon('lightbulb', 12)} 로그에 나온 이름: ${sp.slice(0, 12).map((n) => `<button type="button" class="chip pick" data-n="${esc(n)}">${esc(n)}</button>`).join(' ')} <span>(누르면 캐릭터 칸에 추가)</span></p>` : ''}
      <div class="row2">
        <div><label class="lbl" for="lg-sn">${icon('layers', 13)} 시리즈 (여러 로그를 이어 보기)</label><input class="input" id="lg-sn" list="lg-sl" value="${esc(d.series?.name || '')}" maxlength="60" placeholder="예: ○○ 캠페인">${datalist('lg-sl', items(T.log).map((l) => l.data.series?.name).filter(Boolean))}</div>
        <div><label class="lbl" for="lg-no">회차</label><input class="input" id="lg-no" type="number" min="1" max="999" value="${esc(d.series?.no || '')}" placeholder="1"></div>
      </div>
      <label class="lbl">공개 설정</label>
      <div class="seg full" id="lg-vis"><button type="button" data-v="pub" class="${!d.private && !d.pwHash ? 'on' : ''}">${icon('eye', 14)} 공개</button><button type="button" data-v="priv" class="${d.private && !d.pwHash ? 'on' : ''}">${icon('eye-off', 14)} 비공개</button><button type="button" data-v="pw" class="${d.pwHash ? 'on' : ''}">${icon('lock', 14)} 비밀번호</button></div>
      <div id="lg-pwrow" ${d.pwHash ? '' : 'hidden'}><input class="input" id="lg-pw" type="password" autocomplete="new-password" placeholder="${d.pwHash ? '바꾸려면 새 비밀번호 입력 (비우면 그대로)' : '로그를 열 때 물어볼 비밀번호'}" maxlength="40"></div>
      <p class="muted small" id="lg-vis-help"></p>
      <label class="lbl" for="lg-rv">${icon('pen-line', 13)} 후기</label><textarea class="input" id="lg-rv" rows="3" placeholder="세션 후기, 기억에 남는 장면…">${esc(d.review || '')}</textarea>`,
    actions: [
      { label: '취소', cls: 'ghost', value: () => null },
      { label: it ? '저장' : '로그 저장', cls: 'primary', icon: 'check', value: async (w) => {
        const v = (id) => w.querySelector(id).value.trim();
        const title = v('#lg-t');
        if (!title) { toast('로그 제목을 입력해주세요', 'error'); return false; }
        const vis = w.querySelector('#lg-vis .on').dataset.v;
        let pwHash = vis === 'pw' ? d.pwHash || '' : '';
        let pwSalt = vis === 'pw' ? d.pwSalt || '' : '';
        if (vis === 'pw' && v('#lg-pw')) { pwSalt = crypto.randomUUID(); pwHash = await sha(`${pwSalt}:${v('#lg-pw')}`); }
        if (vis === 'pw' && !pwHash) { toast('비밀번호를 입력해주세요', 'error'); return false; }
        const sn = v('#lg-sn');
        return { title, scenarioId: v('#lg-s'), writer: v('#lg-w'), rule: v('#lg-r'), date: v('#lg-d'), kp: v('#lg-kp'), pl: splitList(v('#lg-pl')), chars: splitList(v('#lg-ch')),
          series: sn ? { name: sn, no: v('#lg-no') || '' } : null, private: vis !== 'pub', pwHash, pwSalt, review: w.querySelector('#lg-rv').value };
      } },
    ],
    onOpen: (w) => {
      const help = { pub: '목록에 그대로 보여요.', priv: '목록에서 숨겨져요. (나중에 로그 공유 기능이 생겨도 공유되지 않아요)', pw: '목록에서 숨겨지고, 열 때마다 비밀번호를 물어봐요.' };
      const sync = () => { const v = w.querySelector('#lg-vis .on').dataset.v; w.querySelector('#lg-pwrow').hidden = v !== 'pw'; w.querySelector('#lg-vis-help').textContent = help[v]; };
      sync();
      w.querySelector('#lg-vis').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; w.querySelectorAll('#lg-vis button').forEach((x) => x.classList.toggle('on', x === b)); sync(); });
      w.querySelector('#lg-s').addEventListener('change', (e) => {
        const s = get(e.target.value); if (!s) return;
        if (!w.querySelector('#lg-w').value) w.querySelector('#lg-w').value = s.data.writer || '';
        if (!w.querySelector('#lg-r').value) w.querySelector('#lg-r').value = s.data.rule || '';
      });
      w.querySelectorAll('.chip.pick').forEach((b) => (b.onclick = () => {
        const ch = w.querySelector('#lg-ch'); const cur = splitList(ch.value);
        if (!cur.includes(b.dataset.n)) ch.value = [...cur, b.dataset.n].join(', ');
        b.classList.add('on');
      }));
    },
  });
  if (!res) return null;
  if (it) { update(it.id, res); if (res.pwHash !== d.pwHash) unlockedLogs.delete(it.id); toast('저장했어요', 'ok'); return it.id; }
  const n = create(T.log, { ...res, source: seed.source || '', file: seed.file || '', msgs: seed.msgs || [], ...(seed.css ? { css: seed.css } : {}) });
  unlockedLogs.add(n.id);
  toast('로그를 저장했어요', 'ok');
  return n.id;
}

async function askPassword(l) {
  if (!l.data.pwHash || unlockedLogs.has(l.id)) return true;
  const ok = await modal({
    title: '비밀번호가 걸린 로그',
    body: `<p class="muted small">${esc(l.data.title)}</p><input class="input" id="lp" type="password" placeholder="비밀번호" autocomplete="off">`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '열기', cls: 'primary', icon: 'lock-open', value: async (w) => {
      const h = await sha(`${l.data.pwSalt}:${w.querySelector('#lp').value}`);
      if (h !== l.data.pwHash) { toast('비밀번호가 달라요', 'error'); return false; }
      return true;
    } }],
    onOpen: (w, close) => w.querySelector('#lp').addEventListener('keydown', async (e) => { if (e.key === 'Enter' && !e.isComposing) w.querySelector('.modal-foot .primary').click(); }),
  });
  if (ok) unlockedLogs.add(l.id);
  return !!ok;
}

// 이름별 색 (로그에 색이 없을 때)
const PALETTE = ['#7b6cf6', '#e0607e', '#2f9e6b', '#d08a00', '#3a8fd6', '#b05cc6', '#c2643a', '#4a9c9c'];
const nameColor = (n, map) => { if (!map.has(n)) map.set(n, PALETTE[map.size % PALETTE.length]); return map.get(n); };
// 로그 본문 (꾸밈 적용). 로그 CSS 는 이 상자 안에만 먹도록 범위를 좁혀 <style> 로 함께 넣음
function msgsHTML(msgs, tabFilter = '', d = {}, id = '') {
  const colors = new Map();
  const css = [d.css || ''];
  const body = msgs.filter((m) => !tabFilter || (m.tab || 'main') === tabFilter).map((m) => {
    const c = /^#[0-9a-f]{3,8}$/i.test(m.c || '') && !/^#(0{3}|0{6}|fff|ffffff)$/i.test(m.c) ? m.c : nameColor(m.n || '-', colors);
    const html = msgBody(m, css);
    if (m.k === 'desc') return `<div class="lm desc">${html}</div>`;
    return `<div class="lm ${m.k === 'roll' ? 'roll' : ''} ${m.k === 'emote' ? 'emote' : ''} ${m.tab && m.tab !== 'main' ? 'lm-side' : ''}">
      ${m.tab && m.tab !== 'main' ? `<span class="lm-tab">${esc(m.tab)}</span>` : ''}<b class="lm-n" style="color:${c}">${esc(m.n || '')}</b>
      <span class="lm-t">${m.k === 'roll' ? icon('dices', 13) : ''}${html}</span></div>`;
  }).join('');
  const style = id ? scopeCss(css.join('\n'), `.lgx[data-lgs="${CSS.escape(id)}"]`) : '';
  return `${style ? `<style>${style}</style>` : ''}${body}`;
}
function logMetaHTML(d) {
  const scn = d.scenarioId && get(d.scenarioId);
  const row = (ic, k, v) => (v ? `<div>${icon(ic, 14)}<span class="muted">${k}</span><b>${esc(v)}</b></div>` : '');
  return `<div class="log-meta">
    ${row('book-marked', '시나리오', scn ? scn.data.title : '')}${row('feather', '라이터', d.writer)}${row('dices', '룰', d.rule)}${row('calendar-days', '플레이 날짜', d.date)}
    ${row('crown', 'KP', d.kp)}${row('users', 'PL', (d.pl || []).join(', '))}${row('contact', '캐릭터', (d.chars || []).join(', '))}
  </div>`;
}

async function renderLog(root, id) {
  const l = get(id);
  if (!l || l.type !== T.log) { root.innerHTML = emptyState('message-circle', '로그를 찾을 수 없어요', '', '<a class="btn primary" href="#/trpg/logs">로그 목록</a>'); return; }
  if (!(await askPassword(l))) { root.innerHTML = emptyState('lock', '비밀번호가 걸린 로그예요', '비밀번호를 입력해야 볼 수 있어요.', `<button class="btn primary" id="re">${icon('lock-open', 16)} 다시 입력</button> <a class="btn ghost" href="#/trpg/logs">목록으로</a>`); root.querySelector('#re').onclick = () => renderLog(root, id); return; }
  const d = l.data;
  const tabs = [...new Set((d.msgs || []).map((m) => m.tab || 'main'))];
  let tab = '';
  const ser = d.series?.name ? items(T.log).filter((x) => x.data.series?.name === d.series.name).sort((a, b) => (+a.data.series.no || 0) - (+b.data.series.no || 0)) : [];
  const idx = ser.findIndex((x) => x.id === id);
  const draw = () => {
    root.innerHTML = `
      <a class="back" href="#/trpg/logs">${icon('arrow-left', 16)} 플레이 로그</a>
      <header class="log-head">
        <div class="lc-top">${d.rule ? `<span class="chip">${icon('dices', 11)} ${esc(d.rule)}</span>` : ''}${d.series?.name ? `<a class="chip ser" href="#/trpg/series/${encodeURIComponent(d.series.name)}">${icon('layers', 11)} ${esc(d.series.name)} ${d.series.no ? `${esc(d.series.no)}화` : ''}</a>` : ''}${d.private && !d.pwHash ? `<span class="chip">${icon('eye-off', 11)} 비공개</span>` : ''}${d.pwHash ? `<span class="chip warn">${icon('lock', 11)} 비밀번호</span>` : ''}${d.source ? `<span class="chip ghost">${SRC[d.source]} 로그</span>` : ''}</div>
        <h1>${esc(d.title)}</h1>
        <div class="btn-row"><button class="btn ghost sm w" id="lg-e">${icon('pencil', 14)}<span>정보 수정</span></button><button class="btn ghost sm danger" id="lg-x">${icon('trash', 14)}</button></div>
      </header>
      ${logMetaHTML(d)}
      ${ser.length > 1 ? `<nav class="ser-nav">${idx > 0 ? `<a class="btn ghost sm" href="#/trpg/log/${ser[idx - 1].id}">${icon('chevron-left', 14)} ${esc(ser[idx - 1].data.series.no || '')}화</a>` : '<span></span>'}<a class="muted small" href="#/trpg/series/${encodeURIComponent(d.series.name)}">${icon('layers', 13)} ${esc(d.series.name)} · ${idx + 1}/${ser.length} · 이어서 보기</a>${idx < ser.length - 1 ? `<a class="btn ghost sm" href="#/trpg/log/${ser[idx + 1].id}">${esc(ser[idx + 1].data.series.no || '')}화 ${icon('chevron-right', 14)}</a>` : '<span></span>'}</nav>` : ''}
      ${tabs.length > 1 ? `<div class="seg" id="lg-tabs"><button class="${!tab ? 'on' : ''}" data-t="">전체</button>${tabs.map((t) => `<button class="${tab === t ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}
      <section class="log-view card lgx" data-lgs="${esc(id)}">${(d.msgs || []).length ? msgsHTML(d.msgs, tab, d, id) : '<p class="muted center">로그 내용이 없어요. 로그 파일을 올리면 여기에 보여요.</p>'}</section>
      <section class="card log-review">
        <h3>${icon('pen-line', 16)} 후기</h3>
        <textarea class="input" id="lg-rv" rows="4" ${readOnly() ? 'readonly' : ''} placeholder="세션 후기, 기억에 남는 장면, 다음에 하고 싶은 것…">${esc(d.review || '')}</textarea>
        <p class="muted small">${icon('save', 12)} 입력하는 대로 저장돼요.</p>
      </section>`;
    root.querySelector('#lg-e').onclick = async () => { if (await editLog(l)) renderLog(root, id); };
    root.querySelector('#lg-x').onclick = async () => { if (await confirmBox(`'${d.title}' 로그를 삭제할까요?`, '삭제', true)) { remove(id); toast('삭제했어요', 'ok'); location.hash = '#/trpg/logs'; } };
    root.querySelector('#lg-rv').addEventListener('input', (e) => update(id, { review: e.target.value }, { silent: true }));
    root.querySelector('#lg-tabs')?.addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (!b) return; tab = b.dataset.t; draw(); });
  };
  draw();
}

// 시리즈 이어 보기: 같은 시리즈의 로그를 회차 순서대로 한 화면에
async function renderSeries(root, name) {
  const ser = items(T.log).filter((x) => x.data.series?.name === name).sort((a, b) => (+a.data.series.no || 0) - (+b.data.series.no || 0));
  if (!ser.length) { root.innerHTML = emptyState('layers', '시리즈를 찾을 수 없어요', '', '<a class="btn primary" href="#/trpg/logs?v=series">시리즈 목록</a>'); return; }
  const draw = () => {
    root.innerHTML = `
      <a class="back" href="#/trpg/logs?v=series">${icon('arrow-left', 16)} 시리즈 목록</a>
      <header class="log-head"><div class="lc-top"><span class="chip ser">${icon('layers', 11)} 시리즈 · ${ser.length}편</span>${ser[0].data.rule ? `<span class="chip">${icon('dices', 11)} ${esc(ser[0].data.rule)}</span>` : ''}</div><h1>${esc(name)}</h1></header>
      <nav class="ser-toc card">${ser.map((l) => `<a href="#ep-${l.id}">${esc(l.data.series.no || '')}화 · ${esc(l.data.title)} ${l.data.pwHash && !unlockedLogs.has(l.id) ? icon('lock', 12) : ''}</a>`).join('')}</nav>
      ${ser.map((l) => {
        const locked = l.data.pwHash && !unlockedLogs.has(l.id);
        return `<section class="ser-ep" id="ep-${l.id}">
          <h2 class="ep-h"><span>${esc(l.data.series.no || '')}화</span> ${esc(l.data.title)} <a class="muted small" href="#/trpg/log/${l.id}">${icon('arrow-right', 13)} 이 화만 보기</a></h2>
          ${locked ? `<div class="empty">${icon('lock', 28)}<p>비밀번호가 걸린 회차예요.</p><button class="btn primary sm" data-unlock="${l.id}">${icon('lock-open', 14)} 비밀번호 입력</button></div>`
          : `${logMetaHTML(l.data)}<div class="log-view card lgx" data-lgs="${esc(l.id)}">${msgsHTML(l.data.msgs || [], '', l.data, l.id)}</div>${l.data.review ? `<div class="card log-review"><h3>${icon('pen-line', 15)} 후기</h3><p>${esc(l.data.review).replace(/\n/g, '<br>')}</p></div>` : ''}`}
        </section>`;
      }).join('')}`;
    root.querySelectorAll('[data-unlock]').forEach((b) => (b.onclick = async () => { if (await askPassword(get(b.dataset.unlock))) draw(); }));
    root.querySelectorAll('.ser-toc a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); root.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth' }); }));
  };
  draw();
}

// ================= 예시 데이터 (미리보기용) =================
const sampleBtn = () => (cloud() ? '' : `<button class="btn ghost" data-sample>${icon('sparkles', 16)} 예시 데이터로 채워보기</button>`);
function bindSample(root, after) {
  root.querySelector('[data-sample]')?.addEventListener('click', async () => { await seedSamples(); toast('예시 시나리오·자료·로그를 넣었어요', 'ok'); after(); });
}
const svgData = (svg) => `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
const cover = (title, a, b, emoji) => svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><text x="40" y="250" font-size="120" opacity=".35">${emoji}</text><text x="40" y="320" font-family="sans-serif" font-size="40" font-weight="700" fill="#fff">${title}</text></svg>`);
const standSvg = (color, face) => svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420"><ellipse cx="150" cy="120" rx="70" ry="78" fill="${color}"/><path d="M40 420 Q40 230 150 220 Q260 230 260 420Z" fill="${color}"/><text x="150" y="140" font-size="56" text-anchor="middle">${face}</text></svg>`);
const mapSvg = (title, color) => svgData(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="${color}"/><g stroke="#ffffff55" stroke-width="2">${Array.from({ length: 13 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="420"/>`).join('')}${Array.from({ length: 9 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="640" y2="${i * 50}"/>`).join('')}</g><rect x="80" y="70" width="200" height="140" fill="#ffffff30" stroke="#fff" stroke-width="3"/><rect x="340" y="200" width="220" height="150" fill="#ffffff30" stroke="#fff" stroke-width="3"/><text x="30" y="400" font-family="sans-serif" font-size="30" font-weight="700" fill="#fff">${title}</text></svg>`);

export async function seedSamples() {
  const s1 = create(T.scn, { title: '등대지기의 마지막 편지', url: 'https://posty.pe/example1', thumb: cover('등대지기의 마지막 편지', '#3a5f8f', '#9a8cff', '🌊'), writer: '라이터 A', rule: 'CoC 7판', players: 'KPC 1 + PC 1', genre: '현대 · 미스터리', time: '텍스트 5~6시간', tags: ['타이만', '엔딩 분기'], status: 'played', extraPlays: 0 });
  const s2 = create(T.scn, { title: '유리정원 살인사건', url: 'https://x.com/example/status/1', thumb: cover('유리정원 살인사건', '#2f9e6b', '#d6f5c9', '🌿'), writer: '라이터 B', rule: '마다미스', players: '4인', genre: '머더 미스터리', time: '보이스 3시간', tags: ['반전', '초심자 추천'], status: 'wish' });
  create(T.scn, { title: '별을 삼킨 도서관', url: 'https://posty.pe/example3', thumb: cover('별을 삼킨 도서관', '#5a2e7a', '#f07fa0', '📚'), writer: '라이터 C', rule: '에모크로아', players: '2인', genre: '판타지 · 감성', time: '텍스트 8시간+', tags: ['장기', '로스트 없음'], status: 'wish' });
  create(T.scn, { title: '심야 편의점 괴담', url: 'https://x.com/example/status/2', thumb: cover('심야 편의점 괴담', '#22212b', '#d9434f', '🏪'), writer: '라이터 D', rule: 'CoC 6판', players: 'PC 2~3', genre: '현대 · 호러', time: '보이스 2시간', tags: ['단편', '로스트 위험'], status: 'played', extraPlays: 1 });
  create(T.res, { kind: 'css', title: '핸드아웃 상자 (밤바다)', tags: ['핸드아웃', '롤20'], note: '/desc 또는 핸드아웃 본문에 붙여넣기', code: '<div style="background:#14213d;color:#e5e5e5;border:1px solid #9a8cff;border-radius:10px;padding:12px 16px;font-family:serif;"><b style="color:#9a8cff;">HO1 · 등대지기</b><br>당신은 오래된 편지 한 통을 받았다.</div>' });
  create(T.res, { kind: 'css', title: '다이스 결과 강조', tags: ['채팅', '롤20'], code: '<span style="background:#fff3d6;color:#a35d00;padding:2px 8px;border-radius:99px;font-weight:700;">🎲 크리티컬!</span>' });
  [['기본', '🙂'], ['웃음', '😄'], ['놀람', '😮'], ['부상', '🤕']].forEach(([t, f]) => create(T.res, { kind: 'stand', char: '한여름', title: t, image: standSvg('#9a8cff', f) }));
  [['기본', '😐'], ['미소', '😌'], ['분노', '😠']].forEach(([t, f]) => create(T.res, { kind: 'stand', char: '서도윤', title: t, image: standSvg('#f07fa0', f) }));
  create(T.res, { kind: 'map', title: '등대 1층', scenario: '등대지기의 마지막 편지', image: mapSvg('등대 1층', '#3a5f8f') });
  create(T.res, { kind: 'map', title: '유리정원', scenario: '유리정원 살인사건', image: mapSvg('유리정원', '#2f9e6b') });
  create(T.res, { kind: 'handout', scenario: '등대지기의 마지막 편지', title: 'HO1', target: 'PC', text: '당신은 바닷가 마을의 우체부다. 주소가 지워진 편지 한 통이 계속 마음에 걸린다.' });
  create(T.res, { kind: 'handout', scenario: '등대지기의 마지막 편지', title: 'HO2', target: 'KPC', text: '당신은 등대지기의 손자다. 할아버지가 남긴 일기장의 마지막 장이 찢겨 있다.', secret: true });
  create(T.res, { kind: 'handout', scenario: '유리정원 살인사건', title: '공통 핸드아웃', target: '공통', text: '저택의 유리정원에서 정원사가 쓰러진 채 발견되었다.' });
  const coco = (lines) => lines.map(([tab, n, t, c]) => ({ tab, n, t, c, k: DICE_RE.test(t) ? 'roll' : n ? 'say' : 'desc' }));
  create(T.log, { title: '등대지기 1일차', scenarioId: s1.id, writer: '라이터 A', rule: 'CoC 7판', date: '2026-11-08', kp: '아아', pl: ['친구1'], chars: ['한여름', '서도윤'], series: { name: '등대지기 타이만', no: '1' }, source: 'cocofolia', review: '도입부 분위기가 정말 좋았다. 편지 묘사에서 소름!', msgs: coco([
    ['main', 'KP', '파도 소리가 들립니다. 여름 씨는 우체국 창구에 앉아 있어요.', '#888888'],
    ['main', '한여름', '"오늘도 조용하네…" 편지 더미를 정리한다.', '#7b6cf6'],
    ['main', 'KP', '주소가 지워진 편지 한 통이 눈에 띕니다. 관찰력 판정 부탁드려요.', '#888888'],
    ['main', '한여름', 'CC<=70 관찰력 (1D100<=70) ＞ 23 ＞ 성공', '#7b6cf6'],
    ['main', 'KP', '봉투 뒷면에 희미하게 등대 그림이 찍혀 있습니다.', '#888888'],
    ['other', '친구1', '(앗 시작부터 수상해ㅋㅋ)', '#2f9e6b'],
    ['main', '서도윤', '"그 편지… 우리 할아버지 글씨 같은데."', '#f07fa0'],
  ]) });
  create(T.log, { title: '등대지기 2일차 (엔딩)', scenarioId: s1.id, writer: '라이터 A', rule: 'CoC 7판', date: '2026-11-15', kp: '아아', pl: ['친구1'], chars: ['한여름', '서도윤'], series: { name: '등대지기 타이만', no: '2' }, source: 'cocofolia', private: true, review: '트루 엔딩! 마지막 편지 낭독에서 울 뻔.', msgs: coco([
    ['main', 'KP', '등대 꼭대기, 마지막 계단을 오릅니다.', '#888888'],
    ['main', '서도윤', 'CC<=45 SAN 체크 (1D100<=45) ＞ 12 ＞ 성공', '#f07fa0'],
    ['main', '한여름', '"…같이 읽자, 이 편지."', '#7b6cf6'],
  ]) });
  create(T.log, { title: '심야 편의점 괴담', writer: '라이터 D', rule: 'CoC 6판', date: '2026-10-31', kp: '친구2', pl: ['아아', '친구3'], chars: ['강민재', '윤하늘'], source: 'roll20', review: '', msgs: [
    { n: '', t: '새벽 3시, 편의점 냉장고 불빛이 깜빡인다.', k: 'desc' },
    { n: '강민재', t: '"점장님? 계세요?"', k: 'say' },
    { n: '윤하늘', t: '1d100 → 87', k: 'roll' },
    { n: 'GM', t: '…대답 대신 계산대 위 벨이 울립니다.', k: 'say' },
  ] });
  const pwSalt = 'preview';
  const pwHash = await sha(`${pwSalt}:1234`);
  create(T.log, { title: '유리정원 살인사건 (스포일러)', scenarioId: s2.id, writer: '라이터 B', rule: '마다미스', date: '2026-11-22', kp: '친구4', pl: ['아아', '친구1', '친구2', '친구3'], chars: ['정원사', '집사', '하녀', '탐정'], source: 'cocofolia', pwHash, pwSalt, review: '범인 맞혔다!', msgs: coco([['main', 'GM', '(미리보기 비밀번호: 1234)', '#888888'], ['main', '탐정', '범인은 바로… 당신입니다.', '#3a8fd6']]) });
}
