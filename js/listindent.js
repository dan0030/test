// 글머리·번호 목록의 하위 항목(들여쓰기) — 연성·위키·썰/작업실 글 에디터 공통
// 브라우저의 indent/outdent 명령을 그대로 써서 되돌리기(Ctrl+Z)가 되게 함.
// 목록 밖에서 indent 를 부르면 인용 상자가 생기므로 반드시 이 파일의 함수를 거쳐 부를 것
import { toast } from './ui.js';

const MAX_DEPTH = 6; // 목록이 겹칠 수 있는 단계 (첫 단계 포함)
const LIST = 'ul,ol';

const elOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement);

// 지금 선택이 걸친 첫 항목과 끝 항목 (둘 다 같은 편집 칸의 목록 안일 때만)
function current() {
  const s = window.getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  const host = elOf(r.commonAncestorContainer)?.closest('[contenteditable="true"]');
  const first = elOf(r.startContainer)?.closest('li');
  const last = elOf(r.endContainer)?.closest('li');
  if (!host || !first || !last || !host.contains(first) || !host.contains(last)) return null;
  return { host, first, last };
}
function depth(li, host) {
  let n = 0;
  for (let el = li.parentElement; el && el !== host; el = el.parentElement) if (el.matches(LIST)) n++;
  return n;
}

export const inList = () => !!current();

// dir: 1 = 하위 항목으로, -1 = 상위 항목으로. 바꿨으면 true
export function moveListItem(dir, { quiet = false } = {}) {
  const say = (m) => { if (!quiet) toast(m); };
  const c = current();
  if (!c) { say('글머리·번호 목록 안에 커서를 두고 눌러주세요'); return false; }
  if (dir > 0) {
    if (!c.first.previousElementSibling) { say('바로 위에 항목이 있어야 하위 항목으로 넣을 수 있어요'); return false; }
    if (Math.max(depth(c.first, c.host), depth(c.last, c.host)) >= MAX_DEPTH) { say(`하위 항목은 ${MAX_DEPTH}단계까지 넣을 수 있어요`); return false; }
  } else if (depth(c.first, c.host) < 2) { say('이미 가장 위 단계 항목이에요'); return false; }
  try { document.execCommand('styleWithCSS', false, false); } catch { /* noop */ } // 켜져 있으면 옮긴 글자에 불필요한 span 이 붙음
  document.execCommand(dir > 0 ? 'indent' : 'outdent', false, null);
  if (dir < 0) liftItems(c.host);
  return true;
}
// 붙여넣은 목록은 하위 목록이 항목 안(li > ul)에 있어서, 크롬이 항목을 꺼내면 li 안에 li 가 남음 → 윗 항목 옆으로 옮김
function liftItems(host) {
  const s = window.getSelection();
  const at = [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset];
  let moved = false; let li;
  while ((li = host.querySelector('li > li'))) {
    const up = li.parentElement;
    const rest = [li]; while (rest[rest.length - 1].nextSibling) rest.push(rest[rest.length - 1].nextSibling);
    up.after(...rest); moved = true;
  }
  if (moved) s.setBaseAndExtent(...at);
}

// Tab = 하위 항목, Shift+Tab = 상위 항목. 목록 안에서 눌렀으면 true (그때만 기본 동작을 막음)
export function handleListTab(e) {
  if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || !inList()) return false;
  e.preventDefault();
  moveListItem(e.shiftKey ? -1 : 1, { quiet: true });
  return true;
}
