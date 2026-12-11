// 목록 항목을 손잡이(⋮⋮)로 끌어 순서 바꾸기 (할 일 · 프로젝트 · 작업실 투두 · 마감 계획)
// - 마우스·손가락 모두: 손잡이를 누른 채 위아래로 끌면 항목이 따라 움직이고, 놓으면 저장
// - 키보드: 손잡이에 포커스를 두고 ↑/↓
// 목록을 innerHTML 로 다시 그려도 되도록, 바뀌지 않는 바깥 상자(host)에 한 번만 붙임
// onDrop(ids, list): 옮긴 뒤 그 목록의 항목 id 순서 (바뀐 경우에만 부름)

export const DRAG_HANDLE = 'data-drag';

export function attachListDrag(host, { item = '[data-id]', idOf = (li) => li.dataset.id, onDrop }) {
  if (!host || host.__listDrag) return;
  host.__listDrag = true;
  let drag = null; // { li, list, before, y0 }

  const siblings = (li) => [...li.parentElement.children].filter((x) => x.matches(item));
  const order = (list) => [...list.children].filter((x) => x.matches(item)).map(idOf);

  // 끄는 항목은 그대로 두고 옆 항목을 옮김 (끄는 항목을 DOM 에서 떼면 손가락 추적이 끊길 수 있어서)
  const step = (y) => {
    const { li } = drag;
    const prev = li.previousElementSibling; const next = li.nextElementSibling;
    if (prev?.matches(item)) { const r = prev.getBoundingClientRect(); if (y < r.top + r.height / 2) { li.parentElement.insertBefore(prev, li.nextSibling); return true; } }
    if (next?.matches(item)) { const r = next.getBoundingClientRect(); if (y > r.top + r.height / 2) { li.parentElement.insertBefore(next, li); return true; } }
    return false;
  };
  const scrollBox = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p).overflowY; if ((s === 'auto' || s === 'scroll') && p.scrollHeight > p.clientHeight) return p; } return null; };

  const move = (e) => {
    if (!drag) return;
    e.preventDefault();
    const y = e.clientY;
    let n = 0; while (step(y) && n++ < 50) { /* 빠르게 끌면 여러 칸 */ }
    // 목록 상자나 화면 가장자리에 가면 조금씩 스크롤
    const box = drag.box;
    if (box) { const r = box.getBoundingClientRect(); if (y < r.top + 24) box.scrollTop -= 8; else if (y > r.bottom - 24) box.scrollTop += 8; }
    if (y < 60) window.scrollBy(0, -10); else if (y > window.innerHeight - 60) window.scrollBy(0, 10);
  };
  const end = () => {
    if (!drag) return;
    const { li, list, before } = drag;
    drag = null;
    li.classList.remove('ld-dragging');
    document.body.classList.remove('ld-drag-on');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    const after = order(list);
    if (after.join('|') !== before.join('|')) onDrop(after, list);
  };

  host.addEventListener('pointerdown', (e) => {
    const h = e.target.closest(`[${DRAG_HANDLE}]`);
    if (!h || !host.contains(h) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const li = h.closest(item); if (!li) return;
    e.preventDefault();
    drag = { li, list: li.parentElement, before: order(li.parentElement), box: scrollBox(li) };
    li.classList.add('ld-dragging');
    document.body.classList.add('ld-drag-on');
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  // 휴대폰: 손잡이를 끄는 동안 화면이 스크롤되며 끌기가 끊기지 않게 (iOS Safari 포함)
  host.addEventListener('touchstart', (e) => { if (e.target.closest(`[${DRAG_HANDLE}]`)) e.preventDefault(); }, { passive: false });
  host.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  // 손잡이를 눌렀을 때 항목의 클릭(수정 창 열기 등)이 함께 일어나지 않게
  host.addEventListener('click', (e) => { if (e.target.closest(`[${DRAG_HANDLE}]`)) { e.preventDefault(); e.stopPropagation(); } }, true);
  host.addEventListener('keydown', (e) => {
    const h = e.target.closest(`[${DRAG_HANDLE}]`);
    if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const li = h.closest(item); if (!li) return;
    e.preventDefault();
    const list = li.parentElement; const before = order(list);
    const sib = siblings(li); const i = sib.indexOf(li);
    if (e.key === 'ArrowUp' && i > 0) list.insertBefore(li, sib[i - 1]);
    else if (e.key === 'ArrowDown' && i < sib.length - 1) list.insertBefore(sib[i + 1], li);
    else return;
    const id = idOf(li);
    const after = order(list);
    if (after.join('|') !== before.join('|')) {
      const r = onDrop(after, list);
      // 다시 그린 뒤에도 같은 손잡이에 포커스를 돌려줌
      Promise.resolve(r).then(() => setTimeout(() => {
        const again = [...host.querySelectorAll(item)].find((x) => idOf(x) === id);
        again?.querySelector(`[${DRAG_HANDLE}]`)?.focus();
      }, 0));
    }
  });
}

/** 손잡이 버튼 HTML */
export const dragHandle = (iconHtml, label = '끌어서 순서 바꾸기') => `<button type="button" class="ld-handle" ${DRAG_HANDLE} aria-label="${label} (↑/↓ 키로도 옮겨요)" title="${label}">${iconHtml}</button>`;
