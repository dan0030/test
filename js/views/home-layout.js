// 홈 화면 꾸미기: 홈에 보일 칸(위젯·바로 시작하기·폴더 등)을 켜고 끄고 순서를 바꿈
// 설정은 계정 설정(settings.data.homeLayout)에 저장 → 다른 기기에서도 같은 홈
//   { blocks: [{ k, on }], widgets: [{ k, on, wide }], quick: ['folders', ...] }
// 위젯 안쪽 내용(할 일 등)은 widgets.js가 그리고, 여기서는 위젯 칸의 순서·표시만 정함
import { settings, updateSettings, store } from '../store.js';
import { icon, esc, modal, toast } from '../ui.js';
import { navGroup } from './trpg.js';

// 홈의 큰 칸 (위에서부터 보이는 순서)
export const BLOCKS = [
  ['widgets', 'layout-dashboard', '내 작업 현황', '할 일 · 디데이 · 캘린더 · 프로젝트 트래커'],
  ['quick', 'zap', '바로 시작하기', '자주 쓰는 기능 바로가기'],
  ['rooms', 'users', '내 공동작업실', '참여 중인 작업실과 안 읽은 채팅'],
  ['folders', 'folder-heart', '캐릭터 폴더', '내 폴더 바로가기'],
  ['pinned', 'pin', '고정한 메모', '메모에서 상단 고정한 것'],
  ['recent', 'rotate-ccw-clock', '최근 기록', '최근에 고친 문서 6개'],
];
// '내 작업 현황' 안의 위젯 (id는 widgets.js의 칸 id)
export const WIDGETS = [
  ['todo', 'w-todo', 'list-checks', '할 일'],
  ['dday', 'w-dday', 'calendar-heart', '디데이'],
  ['cal', 'w-cal', 'calendar-days', '캘린더'],
  ['proj', 'w-proj', 'kanban', '프로젝트 트래커'],
];
// 바로 시작하기에 놓을 수 있는 바로가기
export const QUICK = [
  ['folders', '#/folders', 'folder-heart', '캐릭터 폴더', '캐릭터·세계관별로 자료를 묶어요'],
  ['character', '#/new/character', 'contact', '캐릭터 프로필', '위키처럼 설정을 정리해요'],
  ['world', '#/new/world', 'globe', '세계관 문서', '장소·세력·용어를 기록해요'],
  ['story', '#/new/story', 'feather', '연성 쓰기', '회차별로 글을 써요'],
  ['plot', '#/new/plot', 'git-commit-vertical', '플롯·타임라인', '사건 순서를 점검해요'],
  ['ssul', '#/new/ssul', 'scroll-text', '썰 백업', '토글로 썰을 정리해요'],
  ['memo', '#/memo', 'sticky-note', '빠른 메모', '떠오른 생각을 바로 적어요'],
  ['rooms', '#/rooms', 'users', '공동작업실', '친구와 함께 쓰고 마감을 나눠요'],
  ['photos', '#/photos', 'images', '사진 모음', '모든 폴더의 사진 자료'],
  ['commissions', '#/commissions', 'gift', '커미션', '위시리스트 · 신청 · 마감 관리'],
  ['playlists', '#/playlists', 'music', '플레이리스트', '유튜브 링크로 노래 모아 듣기'],
  ['idea', '#/tools?tab=idea', 'lightbulb', '브레인스토밍', '막힐 때 아이디어 뽑기'],
  ['name', '#/tools?tab=name', 'signature', '이름 짓기', '한국·일본·무협·서양식 이름 후보'],
  ['pomo', '#/tools?tab=pomo', 'timer', '뽀모도로', '25분 집중 타이머'],
  ['count', '#/tools?tab=count', 'type', '글자 수 세기', '공백 포함·제외 · 원고지 매수'],
  ['trpg', '#/trpg', 'dices', 'TRPG', '시나리오 · 자료 · 플레이 로그'],
  ['bookmarks', '#/bookmarks', 'bookmark', '북마크', '자주 보는 문서 모아 보기'],
];
const DEFAULT_QUICK = ['folders', 'character', 'world', 'story', 'plot', 'memo', 'rooms', 'name'];
const QUICK_MAX = 12;

// TRPG 메뉴를 숨긴 사람에게는 TRPG 바로가기를 보여주지 않음
const quickAvail = () => QUICK.filter(([k]) => k !== 'trpg' || navGroup());

/** 저장된 설정을 읽고, 빠졌거나 새로 생긴 칸은 기본값으로 채움 */
export function homeLayout() {
  const s = settings().data.homeLayout || {};
  const fill = (saved, all, extra) => {
    const keys = all.map((x) => x[0]);
    const list = (Array.isArray(saved) ? saved : []).filter((x) => x && keys.includes(x.k));
    keys.forEach((k) => { if (!list.some((x) => x.k === k)) list.push({ k, on: true, ...extra(k) }); });
    return list.map((x) => ({ k: x.k, on: x.on !== false, ...(x.wide ? { wide: true } : {}) }));
  };
  const quickKeys = QUICK.map((q) => q[0]);
  const quick = Array.isArray(s.quick) ? s.quick.filter((k) => quickKeys.includes(k)) : DEFAULT_QUICK.slice();
  return { blocks: fill(s.blocks, BLOCKS, () => ({})), widgets: fill(s.widgets, WIDGETS, () => ({})), quick };
}

/** 바로 시작하기에 실제로 보일 바로가기 */
export function quickItems(layout = homeLayout()) {
  const avail = quickAvail();
  return layout.quick.map((k) => avail.find((q) => q[0] === k)).filter(Boolean);
}

/** widgetsHTML()로 만든 위젯 칸을 설정대로 고르고 순서를 맞춤 (bindWidgets 전에 부름) */
export function arrangeWidgets(host, layout = homeLayout()) {
  const grid = host.querySelector('.widget-grid');
  if (!grid) return;
  layout.widgets.forEach((w) => {
    const id = WIDGETS.find((x) => x[0] === w.k)?.[1];
    const el = id && grid.querySelector(`#${id}`);
    if (!el) return;
    if (!w.on) { el.remove(); return; }
    el.classList.toggle('w-wide', !!w.wide);
    grid.appendChild(el); // 설정 순서대로 뒤로 보냄 → 최종 순서가 설정과 같아짐
  });
  // 설정에 없는 새 위젯(나중에 추가된 것)은 그대로 뒤에 남음
}

// ---------------- 홈 꾸미기 창 ----------------
const row = (k, ic, title, sub, on, { wide = null, kind } = {}) => `
  <li class="hl-row ${on ? '' : 'off'}" data-k="${k}" data-kind="${kind}">
    <span class="hl-ic">${icon(ic, 18)}</span>
    <span class="hl-t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
    ${wide !== null ? `<button type="button" class="btn ghost sm hl-wide ${wide ? 'on' : ''}" data-wide aria-pressed="${wide}" title="PC에서 두 칸 너비로 크게 보기">${icon('rectangle-horizontal', 14)} 넓게</button>` : ''}
    <span class="hl-mv">
      <button type="button" class="icon-btn sm" data-up aria-label="${esc(title)} 위로" title="위로">${icon('chevron-up', 16)}</button>
      <button type="button" class="icon-btn sm" data-down aria-label="${esc(title)} 아래로" title="아래로">${icon('chevron-down', 16)}</button>
    </span>
    <label class="hl-sw" title="보이기/숨기기"><input type="checkbox" data-on ${on ? 'checked' : ''} aria-label="${esc(title)} 보이기"><span></span></label>
  </li>`;

function dialogBody(L) {
  const avail = quickAvail();
  const picked = L.quick.filter((k) => avail.some((q) => q[0] === k));
  const rest = avail.filter((q) => !picked.includes(q[0]));
  return `<div class="home-layout">
    <p class="muted small">홈에 보일 칸을 켜고 끄고, 화살표로 순서를 바꿔요. 계정에 저장돼서 다른 기기에서도 같은 홈이 보여요.</p>
    <h5 class="hl-h">${icon('layout-dashboard', 15)} 홈 구성</h5>
    <ul class="hl-list" data-list="blocks">${L.blocks.map((b) => { const d = BLOCKS.find((x) => x[0] === b.k); return row(b.k, d[1], d[2], d[3], b.on, { kind: 'blocks' }); }).join('')}</ul>
    <h5 class="hl-h">${icon('list-checks', 15)} 내 작업 현황 위젯</h5>
    <ul class="hl-list" data-list="widgets">${L.widgets.map((w) => { const d = WIDGETS.find((x) => x[0] === w.k); return row(w.k, d[2], d[3], '', w.on, { wide: !!w.wide, kind: 'widgets' }); }).join('')}</ul>
    <h5 class="hl-h">${icon('zap', 15)} 바로 시작하기 <small class="muted" id="hl-qn">${picked.length}/${QUICK_MAX}</small></h5>
    <p class="muted small">누르면 넣거나 빼요. 넣은 순서대로 보여요.</p>
    <div class="hl-quick" id="hl-quick">
      ${picked.map((k) => { const q = avail.find((x) => x[0] === k); return `<button type="button" class="fchip on" data-q="${k}">${icon(q[2], 14)} ${esc(q[3])}</button>`; }).join('')}
      ${rest.map((q) => `<button type="button" class="fchip" data-q="${q[0]}">${icon(q[2], 14)} ${esc(q[3])}</button>`).join('')}
    </div>
  </div>`;
}

export async function homeLayoutDialog() {
  const read = (w) => {
    const list = (kind) => [...w.querySelectorAll(`[data-list="${kind}"] .hl-row`)].map((li) => ({
      k: li.dataset.k, on: li.querySelector('[data-on]').checked, ...(li.querySelector('[data-wide].on') ? { wide: true } : {}),
    }));
    return { blocks: list('blocks'), widgets: list('widgets'), quick: [...w.querySelectorAll('#hl-quick .fchip.on')].map((b) => b.dataset.q) };
  };
  const v = await modal({
    title: '홈 화면 꾸미기',
    help: 'home',
    body: dialogBody(homeLayout()),
    actions: [
      { label: '기본값으로', cls: 'ghost', icon: 'rotate-ccw', value: (w) => { w.querySelector('.modal-body').innerHTML = dialogBody(layoutDefaults()); return false; } },
      { label: '취소', cls: 'ghost', value: () => null },
      { label: '저장', cls: 'primary', value: (w) => read(w) },
    ],
    onOpen: (w) => {
      w.addEventListener('click', (e) => {
        const li = e.target.closest('.hl-row');
        if (li && e.target.closest('[data-up]')) { li.previousElementSibling?.before(li); li.querySelector('[data-up]').focus(); return; }
        if (li && e.target.closest('[data-down]')) { li.nextElementSibling?.after(li); li.querySelector('[data-down]').focus(); return; }
        const wb = e.target.closest('[data-wide]');
        if (wb) { wb.classList.toggle('on'); wb.setAttribute('aria-pressed', wb.classList.contains('on')); return; }
        const q = e.target.closest('[data-q]');
        if (q) {
          const box = w.querySelector('#hl-quick');
          const on = [...box.querySelectorAll('.fchip.on')];
          if (!q.classList.contains('on') && on.length >= QUICK_MAX) { toast(`바로가기는 ${QUICK_MAX}개까지 넣을 수 있어요`); return; }
          q.classList.toggle('on');
          // 켠 것은 켜진 것들 맨 뒤로, 끈 것은 꺼진 것들 맨 앞으로
          const ons = [...box.querySelectorAll('.fchip.on')].filter((x) => x !== q);
          if (ons.length) ons.at(-1).after(q); else box.prepend(q);
          w.querySelector('#hl-qn').textContent = `${box.querySelectorAll('.fchip.on').length}/${QUICK_MAX}`;
        }
      });
      w.addEventListener('change', (e) => { const c = e.target.closest('[data-on]'); if (c) c.closest('.hl-row').classList.toggle('off', !c.checked); });
    },
  });
  if (!v) return false;
  updateSettings((d) => { d.homeLayout = v; });
  toast('홈 화면을 저장했어요', 'ok');
  return true;
}
const layoutDefaults = () => ({
  blocks: BLOCKS.map(([k]) => ({ k, on: true })),
  widgets: WIDGETS.map(([k]) => ({ k, on: true })),
  quick: DEFAULT_QUICK.slice(),
});

// ---------------- 내 공동작업실 칸 ----------------
export async function fillRoomsBlock(box) {
  if (!box) return;
  if (store.mode !== 'cloud') { box.remove(); return; }
  try {
    const { rpc } = await import('./room-rpc.js');
    const rooms = await rpc('my_rooms');
    if (!box.isConnected) return;
    if (!Array.isArray(rooms) || !rooms.length) { box.remove(); return; }
    const sw = (c) => (c ? `style="--rc:${esc(c)}"` : '');
    box.innerHTML = `<h2 class="sec-h">${icon('users', 18)} <span>내 공동작업실</span> <a class="more" href="#/rooms">전체 보기</a></h2>
      <div class="room-grid">${rooms.slice(0, 4).map((r) => `
        <a class="room-card card" href="#/room/${esc(r.id)}" ${sw(r.color)}>
          <span class="rc-bar"></span>
          <span class="rc-name">${esc(r.name)}</span>
          <span class="rc-meta">${icon('users', 13)} ${r.members}명${+r.soon ? ` · ${icon('calendar-clock', 13)} 일주일 안 마감 ${r.soon}` : ''}${+r.unread ? `<span class="nbadge">${r.unread > 99 ? '99+' : r.unread}</span>` : ''}</span>
        </a>`).join('')}</div>`;
  } catch { box.remove(); }
}
