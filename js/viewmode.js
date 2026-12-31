// 목록 보기 방식 (카드 · 리스트 · 작게 …): 고른 방식은 이 기기에 기억
import { icon } from './ui.js';

const LABEL = { cards: ['layout-grid', '카드'], list: ['rows-3', '리스트'], small: ['grid-3x3', '작게'], table: ['table', '관리표'] };

export function readMode(key, modes) {
  try { const v = localStorage.getItem(key); if (modes.includes(v)) return v; } catch { /* noop */ }
  return modes[0];
}
export function writeMode(key, v) { try { localStorage.setItem(key, v); } catch { /* noop */ } }

export const modeSeg = (modes, cur) => `<div class="seg wm-mode" role="group" aria-label="보기 방식">${modes.map((m) => `<button type="button" data-m="${m}" class="${m === cur ? 'on' : ''}" aria-pressed="${m === cur}">${icon(LABEL[m][0], 14)} ${LABEL[m][1]}</button>`).join('')}</div>`;

/** 이미 그려진 목록(grid) 위에 보기 방식 버튼을 붙임. 모양은 CSS(.as-list, .as-small)로만 바뀜 */
export function attachModes(grid, key, modes) {
  if (!grid) return;
  const bar = document.createElement('div');
  bar.className = 'toolbar-row vm-bar';
  const draw = () => {
    const cur = readMode(key, modes);
    modes.forEach((m) => grid.classList.toggle(`as-${m}`, m === cur));
    bar.innerHTML = modeSeg(modes, cur);
  };
  bar.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (b) { writeMode(key, b.dataset.m); draw(); } });
  draw();
  grid.before(bar);
}
