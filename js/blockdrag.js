// 위키 편집기: 노션처럼 블록(문단·인용구·제목·표·사진 등)을 손잡이로 끌어 순서 바꾸기
// - 마우스: 블록 위에 올리면 왼쪽에 ⋮⋮ 손잡이 → 끌어서 놓을 자리로
// - 휴대폰: 블록을 누르면 손잡이가 나타남 → 손잡이를 누른 채 끌기
// - 키보드: Alt+Shift+↑/↓ 로 지금 커서가 있는 블록을 위·아래로
// 옮긴 뒤 onMoved(host)를 불러 그 칸(챕터 본문)의 내용을 다시 저장하게 함
import { icon } from './ui.js';

const HOST_SEL = '.nw-body[contenteditable="true"]';
const SKIP = /^(BR|STYLE|SCRIPT)$/;

export function attachBlockDrag(doc, onMoved) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'blk-handle';
  handle.setAttribute('aria-label', '블록 끌어서 옮기기 (Alt+Shift+위/아래로도 옮길 수 있어요)');
  handle.title = '끌어서 옮기기 · Alt+Shift+↑/↓';
  handle.innerHTML = icon('grip-vertical', 16);
  handle.hidden = true;
  document.body.appendChild(handle);
  const line = document.createElement('div');
  line.className = 'blk-line';
  line.hidden = true;
  document.body.appendChild(line);

  let cur = null; // 손잡이가 가리키는 블록
  let drag = null; // { block, from }

  const hostOf = (n) => n?.closest?.(HOST_SEL) || null;
  // 칸(host) 바로 아래 자식 = 블록
  const blockOf = (n) => {
    let el = n?.nodeType === 1 ? n : n?.parentElement;
    const host = hostOf(el);
    if (!host || el === host) return null;
    while (el && el.parentElement !== host) el = el.parentElement;
    return el && !SKIP.test(el.tagName) ? el : null;
  };
  const place = (block) => {
    if (!block || !document.body.contains(block)) { handle.hidden = true; cur = null; return; }
    cur = block;
    const r = block.getBoundingClientRect();
    const hr = hostOf(block).getBoundingClientRect();
    handle.style.top = `${r.top + Math.min(r.height / 2, 14) - 12 + window.scrollY}px`;
    handle.style.left = `${Math.max(2, hr.left - 30) + window.scrollX}px`;
    handle.hidden = false;
  };

  const onOver = (e) => { if (!drag) { const b = blockOf(e.target); if (b) place(b); } };
  const onTap = (e) => { if (!drag) place(blockOf(e.target)); };
  doc.addEventListener('mouseover', onOver);
  doc.addEventListener('click', onTap);
  doc.addEventListener('focusin', onTap);
  const hideOnScroll = () => { if (!drag && cur) place(cur); };
  window.addEventListener('scroll', hideOnScroll, { passive: true });

  // 놓을 자리 계산: 포인터 아래 칸에서 블록 사이 위치
  // (손잡이는 본문 왼쪽 바깥에 있으므로 가로 위치는 보지 않고, 세로 위치로 어느 칸인지 찾음)
  const dropTarget = (x, y) => {
    const hosts = [...doc.querySelectorAll(HOST_SEL)].filter((h) => h.offsetParent !== null);
    let host = hosts.find((h) => { const r = h.getBoundingClientRect(); return y >= r.top - 6 && y <= r.bottom + 6; });
    if (!host) {
      // 칸 사이 빈 곳이면 가장 가까운 칸
      let best = Infinity;
      hosts.forEach((h) => { const r = h.getBoundingClientRect(); const dist = Math.min(Math.abs(y - r.top), Math.abs(y - r.bottom)); if (dist < best && dist < 60) { best = dist; host = h; } });
    }
    if (!host) return null;
    const kids = [...host.children].filter((k) => k !== drag.block && !SKIP.test(k.tagName));
    let before = null;
    for (const k of kids) { const r = k.getBoundingClientRect(); if (y < r.top + r.height / 2) { before = k; break; } }
    return { host, before };
  };
  const showLine = (t) => {
    if (!t) { line.hidden = true; return; }
    const hr = t.host.getBoundingClientRect();
    let y;
    if (t.before) y = t.before.getBoundingClientRect().top - 3;
    else { const last = [...t.host.children].filter((k) => k !== drag.block).pop(); y = last ? last.getBoundingClientRect().bottom + 1 : hr.top + 4; }
    line.style.top = `${y + window.scrollY}px`;
    line.style.left = `${hr.left + window.scrollX}px`;
    line.style.width = `${hr.width}px`;
    line.hidden = false;
  };

  let target = null;
  handle.addEventListener('pointerdown', (e) => {
    if (!cur) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    drag = { block: cur, from: hostOf(cur) };
    cur.classList.add('blk-dragging');
    document.body.classList.add('blk-drag-on');
  });
  handle.addEventListener('pointermove', (e) => {
    if (!drag) return;
    target = dropTarget(e.clientX, e.clientY);
    showLine(target);
    handle.style.top = `${e.clientY - 12 + window.scrollY}px`;
    // 가장자리에 가면 화면을 조금씩 내림/올림
    if (e.clientY < 70) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12);
  });
  const finish = () => {
    if (!drag) return;
    const { block, from } = drag;
    block.classList.remove('blk-dragging');
    document.body.classList.remove('blk-drag-on');
    line.hidden = true;
    drag = null;
    if (target && (target.before !== block)) {
      target.host.insertBefore(block, target.before);
      onMoved(from);
      if (target.host !== from) onMoved(target.host);
    }
    target = null;
    place(block);
  };
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('pointercancel', finish);
  handle.addEventListener('click', (e) => e.preventDefault());

  // 키보드로 옮기기
  doc.addEventListener('keydown', (e) => {
    if (!(e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) return;
    const sel = window.getSelection();
    const b = blockOf(sel?.anchorNode);
    if (!b) return;
    e.preventDefault();
    const host = hostOf(b);
    if (e.key === 'ArrowUp' && b.previousElementSibling) host.insertBefore(b, b.previousElementSibling);
    else if (e.key === 'ArrowDown' && b.nextElementSibling) host.insertBefore(b, b.nextElementSibling.nextSibling);
    else return;
    onMoved(host);
    b.scrollIntoView({ block: 'nearest' });
    place(b);
  });

  return () => {
    handle.remove(); line.remove();
    window.removeEventListener('scroll', hideOnScroll);
    doc.removeEventListener('mouseover', onOver); doc.removeEventListener('click', onTap); doc.removeEventListener('focusin', onTap);
  };
}
