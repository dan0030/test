// 유튜브 플레이리스트 재생창 (화면 오른쪽 아래에 떠 있음)
// - 사이트 화면(#view) 밖에 두어서, 다른 화면으로 옮겨 글을 써도 노래가 끊기지 않음
// - 보안 정책상 유튜브 스크립트(iframe_api)는 불러오지 않고, 공식 임베드 창과 postMessage 로만 주고받음
import { get } from './store.js';
import { icon, esc, toast } from './ui.js';

const HOST = 'https://www.youtube-nocookie.com';
const ORIGINS = [HOST, 'https://www.youtube.com'];
const listeners = new Set();
let box = null; let frame = null; let ping = null;
let cur = null; // { fid, pid, tid, v }
let order = []; // 재생 순서 (곡 id)
let shuffle = false;
let repeat = 'all'; // all | one | off
let armed = false; // 지금 곡이 실제로 재생을 시작했는지 (앞 곡의 '끝남' 신호를 두 번 세지 않게)
let talking = false; // 재생창이 응답하는지
let fails = 0;

/** fn(info): 곡이 바뀌거나 멈췄을 때. info.meta 가 있으면 유튜브가 알려준 제목·채널 */
export function onPlayer(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = (extra = {}) => listeners.forEach((fn) => { try { fn({ ...(cur || {}), ...extra }); } catch (e) { console.error(e); } });
export const nowPlaying = () => cur;

const playlist = () => (cur ? (get(cur.fid)?.data.playlists || []).find((p) => p.id === cur.pid) : null);
const trackOf = (id) => playlist()?.tracks?.find((t) => t.id === id);
const mix = (a) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

function setOrder(first) {
  const ids = (playlist()?.tracks || []).map((t) => t.id);
  order = shuffle ? [first, ...mix(ids.filter((x) => x !== first))] : ids;
}

const post = (m) => frame?.contentWindow?.postMessage(JSON.stringify({ id: 'onote-yt', channel: 'widget', ...m }), HOST);
const command = (func, ...args) => post({ event: 'command', func, args });
function hello() {
  clearInterval(ping);
  let n = 0;
  const say = () => { if (talking || n++ > 20) { clearInterval(ping); return; } post({ event: 'listening' }); };
  say(); ping = setInterval(say, 400);
}

function mount() {
  if (box) return;
  box = document.createElement('section');
  box.className = 'yt-dock';
  box.setAttribute('aria-label', '플레이리스트 재생창');
  box.innerHTML = `<div class="yt-frame"></div>
    <div class="yt-info"><b data-t></b><a data-pl class="muted small"></a></div>
    <div class="yt-ctl">
      <button type="button" class="icon-btn sm" data-c="shuffle"></button>
      <button type="button" class="icon-btn sm" data-c="prev" title="이전 곡" aria-label="이전 곡">${icon('skip-back', 17)}</button>
      <button type="button" class="icon-btn sm" data-c="next" title="다음 곡" aria-label="다음 곡">${icon('skip-forward', 17)}</button>
      <button type="button" class="icon-btn sm" data-c="repeat"></button>
      <a class="btn ghost sm" data-yt target="_blank" rel="noopener noreferrer">유튜브에서 열기</a>
      <button type="button" class="icon-btn sm" data-c="close" title="재생창 닫기" aria-label="재생창 닫기">${icon('x', 17)}</button>
    </div>`;
  box.addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]')?.dataset.c;
    if (c === 'close') stop();
    if (c === 'prev') step(-1);
    if (c === 'next') step(1);
    if (c === 'shuffle') { shuffle = !shuffle; setOrder(cur.tid); drawInfo(); }
    if (c === 'repeat') { repeat = { all: 'one', one: 'off', off: 'all' }[repeat]; drawInfo(); }
  });
  document.body.appendChild(box);
  document.body.classList.add('has-yt');
}

function drawInfo() {
  if (!box || !cur) return;
  const t = trackOf(cur.tid); const p = playlist();
  box.querySelector('[data-t]').textContent = t?.title || '유튜브 영상';
  const a = box.querySelector('[data-pl]');
  a.textContent = p?.title || '플레이리스트'; a.href = `#/folder/${cur.fid}?tab=music&pl=${cur.pid}`;
  box.querySelector('[data-yt]').href = `https://www.youtube.com/watch?v=${cur.v}`;
  const sh = box.querySelector('[data-c="shuffle"]');
  sh.innerHTML = icon('shuffle', 16); sh.classList.toggle('on', shuffle); sh.title = `섞어서 재생: ${shuffle ? '켜짐' : '꺼짐'}`;
  const rp = box.querySelector('[data-c="repeat"]');
  rp.innerHTML = `${icon('repeat', 16)}${repeat === 'one' ? '<i>1</i>' : ''}`; rp.classList.toggle('on', repeat !== 'off');
  rp.title = `반복: ${{ all: '전체', one: '한 곡', off: '꺼짐' }[repeat]}`;
  [sh, rp].forEach((b) => b.setAttribute('aria-label', b.title));
}

function load(tid) {
  const t = trackOf(tid);
  if (!t) return;
  cur = { ...cur, tid, v: t.v };
  armed = false;
  mount();
  if (frame && talking) command('loadVideoById', t.v, 0);
  else {
    talking = false;
    frame = document.createElement('iframe');
    frame.title = '유튜브 재생창';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.referrerPolicy = 'strict-origin-when-cross-origin'; // 유튜브는 보낸 사이트 주소가 없으면 재생을 막음(오류 153)
    frame.src = `${HOST}/embed/${t.v}?autoplay=1&enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}`;
    frame.addEventListener('load', hello);
    box.querySelector('.yt-frame').replaceChildren(frame);
  }
  drawInfo();
  emit();
}

/** 플레이리스트 재생. tid 를 비우면 처음(섞기면 아무 곡)부터 */
export function play(fid, pid, tid = null, opts = {}) {
  cur = { fid, pid, tid: null, v: '' };
  if ('shuffle' in opts) shuffle = opts.shuffle;
  const ids = (playlist()?.tracks || []).map((t) => t.id);
  if (!ids.length) { stop(); return; }
  const first = tid || (shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
  fails = 0;
  setOrder(first);
  load(first);
}

export function stop() {
  clearInterval(ping);
  box?.remove(); box = null; frame = null; talking = false; cur = null; order = [];
  document.body.classList.remove('has-yt');
  emit();
}

function step(d, auto = false) {
  if (!cur) return;
  // 재생 중에 곡을 더하거나 빼고 순서를 바꿔도 맞게
  const ids = (playlist()?.tracks || []).map((t) => t.id);
  if (!ids.length) { stop(); return; }
  const at = order.indexOf(cur.tid);
  const list = shuffle ? [...order.filter((x) => ids.includes(x) || x === cur.tid), ...ids.filter((x) => !order.includes(x))] : ids;
  let i = list.indexOf(cur.tid);
  if (i < 0) i = Math.min(at, list.length) - (d > 0 ? 1 : 0); // 지금 곡이 지워졌으면 그 자리의 다음 곡
  let n = i + d;
  if (n >= list.length || n < 0) {
    if (auto && repeat === 'off') return;
    n = n < 0 ? list.length - 1 : 0;
  }
  order = list.filter((x) => ids.includes(x));
  const next = ids.includes(list[n]) ? list[n] : order[0];
  load(next);
}

function onState(s) {
  if (s === 1 || s === 3) { armed = true; if (s === 1) fails = 0; }
  if (s === 0 && armed) {
    armed = false;
    if (repeat === 'one' && trackOf(cur.tid)) load(cur.tid); else step(1, true);
  }
}

window.addEventListener('message', (e) => {
  if (!frame || e.source !== frame.contentWindow || !ORIGINS.includes(e.origin)) return;
  let m; try { m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data; } catch { return; }
  if (!m || !m.event) return;
  if (!talking) {
    talking = true;
    ['onStateChange', 'onError'].forEach((x) => command('addEventListener', x));
  }
  if (m.event === 'onStateChange') onState(+m.info);
  if ((m.event === 'infoDelivery' || m.event === 'initialDelivery') && m.info) {
    const vd = m.info.videoData;
    if (vd?.title && vd.video_id === cur?.v) { emit({ meta: { title: String(vd.title), by: String(vd.author || '') } }); drawInfo(); }
    if (typeof m.info.playerState === 'number') onState(m.info.playerState);
  }
  if (m.event === 'onError' && cur) {
    fails++;
    const t = trackOf(cur.tid);
    const many = fails >= order.length;
    toast(`'${(t?.title || '이 영상').slice(0, 40)}'은(는) 여기서 재생할 수 없어요.${many ? '' : ' 다음 곡으로 넘어가요.'}`, 'error');
    if (!many) step(1, true);
  }
});
