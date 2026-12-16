// 플레이 로그 꾸밈 살리기
// - 로그 속 HTML 꾸밈(굵게·색·표·이미지…)과 CSS(<style>·style 속성), 이미지 주소를 '적용된 모습'으로 보여줌
// - 위험한 것은 모두 걸러냄: 스크립트·이벤트 속성·iframe·폼 → 삭제 / javascript: 주소 → 삭제
//   CSS 는 로그 상자(.lgx) 안에서만 먹도록 범위를 좁히고, 로그 속 class·id 이름은 'lx-' 를 붙여 사이트 화면과 섞이지 않게 함
import { esc } from './ui.js';

const TAGS = ['b', 'strong', 'i', 'em', 'u', 's', 'strike', 'del', 'ins', 'sub', 'sup', 'small', 'big', 'mark', 'span', 'div', 'p', 'br', 'hr', 'font', 'center',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'img', 'ruby', 'rt', 'rp',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'colgroup', 'col', 'details', 'summary', 'figure', 'figcaption', 'abbr', 'q', 'cite', 'kbd', 'wbr', 'section', 'article', 'header', 'footer', 'aside', 'nav'];
const ATTR = ['style', 'class', 'id', 'href', 'src', 'alt', 'title', 'width', 'height', 'color', 'size', 'face', 'align', 'valign', 'colspan', 'rowspan', 'open', 'start', 'type', 'bgcolor', 'border', 'cellpadding', 'cellspacing'];
const URI_OK = /^(?:https?:|data:image\/(?:png|jpe?g|gif|webp|avif);base64,|#)/i;
const CFG = { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ATTR, ALLOWED_URI_REGEXP: URI_OK, ALLOW_DATA_ATTR: false,
  // 주소가 아닌 속성(size·face·width·align…)은 주소 검사에서 빼야 값이 지워지지 않음
  ADD_URI_SAFE_ATTR: ATTR.filter((a) => a !== 'href' && a !== 'src') };
const CSS_MAX = 120 * 1024;

const purify = () => window.DOMPurify;
const BAD_VAL = /expression\s*\(|javascript:|vbscript:|-moz-binding|behavior\s*:|@import/i;
// url(...) 은 https 주소·data 이미지만
const badUrl = (v) => [...v.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)].some((m) => !/^(https:|data:image\/)/i.test(m[2].trim()));
function cleanDecl(name, val) {
  if (/^(behavior|-moz-binding)$/i.test(name) || BAD_VAL.test(val) || badUrl(val)) return null;
  if (name === 'position' && /fixed|sticky/i.test(val)) return 'absolute'; // 화면 전체를 덮지 못하게
  return val;
}
// CSSStyleDeclaration → 안전한 "k:v;..." 문자열
function declText(st) {
  const out = [];
  for (let i = 0; i < st.length; i++) {
    const k = st[i];
    const v = cleanDecl(k, st.getPropertyValue(k));
    if (v != null && v !== '') out.push(`${k}:${v}${st.getPropertyPriority(k) ? ' !important' : ''}`);
  }
  return out.join(';');
}
let probe;
function cleanStyleAttr(s) {
  probe = probe || document.implementation.createHTMLDocument('').createElement('div');
  probe.setAttribute('style', s || '');
  return declText(probe.style);
}

const pfx = (n) => `lx-${n}`;
const NAME = '-?[_a-zA-Z\\u00a0-\\uffff][\\w\\u00a0-\\uffff-]*';
const reClass = new RegExp(`([.#])(${NAME})`, 'g');
// 최상위 쉼표로만 나누기 (:is(a, b) 같은 괄호 안 쉼표는 그대로)
function splitSel(s) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(' || ch === '[') depth++; else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && !depth) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}
function scopeSel(sel, scope) {
  return splitSel(sel).map((s) => {
    s = s.replace(reClass, (_, p, n) => `${p}${pfx(n)}`);
    // html / body / :root 로 시작하면 로그 상자 자체를 가리키게
    const m = s.match(/^(?::root|html)(?:\s*>?\s*body\b)?|^body\b/i);
    if (m) { const rest = s.slice(m[0].length).trim(); return rest ? `${scope} ${rest}` : scope; }
    return `${scope} ${s}`;
  }).join(',');
}
function scopeRules(rules, scope) {
  let out = '';
  for (const r of rules) {
    if (r.selectorText != null && r.style) { // 일반 규칙
      const body = declText(r.style);
      if (body) out += `${scopeSel(r.selectorText, scope)}{${body}}`;
    } else if (r.media && r.cssRules) out += `@media ${r.media.mediaText}{${scopeRules(r.cssRules, scope)}}`;
    else if (r.conditionText != null && r.cssRules) out += `@supports ${r.conditionText}{${scopeRules(r.cssRules, scope)}}`;
    else if (r.name != null && r.cssRules && /keyframes/i.test(r.cssText.slice(0, 20))) { // @keyframes
      out += `@keyframes ${r.name}{${[...r.cssRules].map((k) => `${k.keyText}{${declText(k.style)}}`).join('')}}`;
    }
    // @import · @font-face · 그 밖의 규칙은 버림
  }
  return out;
}
// 로그 CSS 를 이 로그 상자 안으로만 적용되게 바꿈. 실패하면 빈 문자열
export function scopeCss(css, scope) {
  if (!css || !css.trim()) return '';
  try {
    const sh = new CSSStyleSheet();
    sh.replaceSync(String(css).slice(0, CSS_MAX));
    return scopeRules(sh.cssRules, scope).replace(/</g, '\\3c ');
  } catch { return ''; }
}

// ---- 파일을 읽을 때: 꾸밈이 있는 메시지의 HTML 을 정리해 보관 ----
export const hasMarkup = (el) => !!el.querySelector('*:not(br)');
export function storeHtml(el) {
  if (!purify() || !hasMarkup(el)) return '';
  const h = purify().sanitize(el.innerHTML, CFG).trim();
  return h.length > 20000 ? '' : h;
}
// 파일 전체의 <style> 모음 (나중에 볼 때 범위를 좁혀 적용)
export function collectCss(doc) {
  return [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n').slice(0, CSS_MAX);
}

// ---- 볼 때: 글 속 HTML 코드 · 이미지 주소까지 살려서 안전한 HTML 로 ----
const TAG_IN_TEXT = /<\/?[a-z][\w-]*(\s[^<>]*)?\/?>/i;
const URL_RE = /https?:\/\/[^\s<>"'　]+/g;
const IMG_RE = /\.(png|jpe?g|gif|webp|avif|bmp)(\?[^\s]*)?$/i;

function linkify(root) {
  const doc = root.ownerDocument;
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  while (walk.nextNode()) { const n = walk.currentNode; if (/https?:\/\//.test(n.nodeValue) && !n.parentElement.closest('a')) hits.push(n); }
  hits.forEach((n) => {
    const frag = doc.createDocumentFragment();
    let last = 0;
    n.nodeValue.replace(URL_RE, (m, at) => {
      let url = m.replace(/[)\].,!?。、]+$/, '');
      frag.append(n.nodeValue.slice(last, at));
      if (IMG_RE.test(url)) {
        const img = doc.createElement('img'); img.src = url; img.alt = ''; img.className = 'lm-img';
        img.setAttribute('loading', 'lazy'); img.setAttribute('referrerpolicy', 'no-referrer');
        frag.append(img);
      } else {
        const a = doc.createElement('a'); a.href = url; a.textContent = url; frag.append(a);
      }
      last = at + url.length;
      return m;
    });
    frag.append(n.nodeValue.slice(last));
    n.replaceWith(frag);
  });
}

// 메시지 하나 → 안전한 HTML. 글 속 <style> 은 css 배열에 모음
export function msgBody(m, css) {
  const t = m.t || '';
  if (!m.h && !t.includes('<') && !t.includes('http')) return esc(t).replace(/\n/g, '<br>'); // 꾸밈 없는 줄은 빠르게
  if (!purify()) return esc(t).replace(/\n/g, '<br>');
  const doc = document.implementation.createHTMLDocument(''); // 화면과 떨어진 문서 → 이미지 로딩·스크립트 실행 없음
  const box = doc.createElement('div');
  if (m.h) box.innerHTML = purify().sanitize(m.h, CFG);
  else box.textContent = t;
  // 글자로 적혀 있는 HTML·CSS 코드 ( <span style="…"> 등 ) 를 실제 꾸밈으로
  const tw = doc.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const coded = [];
  while (tw.nextNode()) if (TAG_IN_TEXT.test(tw.currentNode.nodeValue)) coded.push(tw.currentNode);
  coded.forEach((n) => {
    const tmp = doc.createElement('div');
    const raw = n.nodeValue;
    raw.replace(/<style[^>]*>([\s\S]*?)(<\/style>|$)/gi, (_, c) => { css.push(c); return ''; });
    tmp.innerHTML = purify().sanitize(raw.replace(/<style[^>]*>[\s\S]*?(<\/style>|$)/gi, '').replace(/\n/g, '<br>'), CFG);
    n.replaceWith(...tmp.childNodes);
  });
  if (!m.h) box.innerHTML = box.innerHTML.replace(/\n/g, '<br>');
  linkify(box);
  // 마무리: class·id 에 lx- 붙이기, style 속성 걸러내기, 링크는 새 창, 이미지는 지연 로딩
  box.querySelectorAll('*').forEach((el) => {
    if (el.hasAttribute('class')) el.setAttribute('class', el.getAttribute('class').split(/\s+/).filter(Boolean).map((c) => (c === 'lm-img' ? c : pfx(c))).join(' '));
    if (el.id) el.id = pfx(el.id);
    if (el.hasAttribute('style')) { const s = cleanStyleAttr(el.getAttribute('style')); s ? el.setAttribute('style', s) : el.removeAttribute('style'); }
    if (el.tagName === 'A') {
      const href = el.getAttribute('href') || '';
      if (!/^https?:/i.test(href)) el.removeAttribute('href'); else { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow'); }
    }
    if (el.tagName === 'IMG') { el.setAttribute('loading', 'lazy'); el.setAttribute('referrerpolicy', 'no-referrer'); if (!URI_OK.test(el.getAttribute('src') || '') || /^#/.test(el.getAttribute('src'))) el.remove(); }
  });
  return box.innerHTML;
}
