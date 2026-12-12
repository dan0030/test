// HTML 직접 넣기 창 (연성 에디터 · 위키 편집기에서 함께 씀)
// 사용자가 쓴 HTML 을 각 편집기의 정화 함수로 거른 뒤 미리보기로 보여주고,
// '커서 자리에 넣기' 또는 '이 칸 전체를 HTML 로 고치기' 중 하나로 돌려줌.
// 스크립트·이벤트 속성(onclick 등)·<style>·<iframe>(유튜브·비메오 제외) 등은 정화 단계에서 빠짐.
import { modal, esc, PH, isRef, debounce } from './ui.js';

// 정화 뒤 한 번 더: 화면 전체를 덮을 수 있는 위치 지정, 바깥 클래스 제거
export function tidyHtml(html, { keepClass = false } = {}) {
  const t = document.createElement('template');
  t.innerHTML = html || '';
  t.content.querySelectorAll('[style]').forEach((el) => {
    if (/^(fixed|sticky)$/i.test(el.style.position)) el.style.position = '';
    if (!el.getAttribute('style').trim()) el.removeAttribute('style');
  });
  if (!keepClass) t.content.querySelectorAll('[class]').forEach((el) => el.removeAttribute('class'));
  // 내 사진 참조(data-src)만 있고 src 가 없으면 자리표시 이미지를 채워 둠 (화면에 붙을 때 실제 사진으로 바뀜)
  t.content.querySelectorAll('img[data-src]').forEach((im) => { if (isRef(im.getAttribute('data-src')) && !im.getAttribute('src')) im.setAttribute('src', PH); });
  return t.innerHTML;
}

// 보기 좋게: 문단·블록이 끝날 때 줄을 바꾸고, 사진 자리표시 주소는 숨김
export function prettyHtml(html) {
  return String(html || '')
    .replaceAll(` src="${PH}"`, '')
    .replace(/(<\/(p|div|h[1-6]|blockquote|li|ul|ol|table|thead|tbody|tr|figure|details|pre)>|<hr>|<br>(?=<(p|div)\b))/gi, '$1\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * @param {object} o
 * @param {(html:string)=>string} o.clean  편집기의 정화 함수
 * @param {string} [o.current]  '전체 고치기'에 채울 지금 내용 (없으면 넣기만 가능)
 * @param {string} [o.whole]  '전체 고치기' 이름 (예: '이 회차 전체')
 * @param {string} [o.previewClass] 미리보기 상자에 붙일 클래스
 * @returns {Promise<{mode:'insert'|'replace', html:string}|null>}
 */
export function htmlDialog({ clean, current = null, whole = '전체', previewClass = '', only = '' }) {
  const canReplace = current != null;
  let mode = only === 'replace' && canReplace ? 'replace' : 'insert';
  const src = canReplace ? prettyHtml(current) : '';
  // 먼저 DOMPurify 로 동작 코드를 걷어낸 뒤(바깥과 떨어진 문서에서 읽어서 아무것도 실행되지 않음) 편집기별 규칙으로 한 번 더 거름
  const purify = (h) => (window.DOMPurify ? window.DOMPurify.sanitize(h, { ADD_TAGS: ['iframe'], ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'target'], FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'] }) : esc(h));
  const out = (w) => tidyHtml(clean(purify(w.querySelector('#hi-code').value || '')));
  return modal({
    title: only === 'replace' ? 'HTML 직접 입력' : 'HTML 넣기',
    wide: true,
    help: 'html',
    body: `<div class="htmlin">
      ${canReplace && !only ? `<div class="seg full" id="hi-mode"><button type="button" class="on" data-m="insert">커서 자리에 넣기</button><button type="button" data-m="replace">${esc(whole)} HTML로 고치기</button></div>` : ''}
      <textarea class="input hi-code" id="hi-code" rows="10" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder='예: &lt;p style="text-align:center;color:#8e4ec6"&gt;가운데 보라색 글&lt;/p&gt;'></textarea>
      <p class="muted small">글자 꾸밈은 <code>style="…"</code> 로 넣어주세요. 안전을 위해 <b>스크립트·onclick 같은 동작 코드·&lt;style&gt; 태그</b>는 자동으로 빠져요.</p>
      <label class="lbl">미리보기</label>
      <div class="hi-prev ${esc(previewClass)}" id="hi-prev"><p class="muted small">위에 HTML을 쓰면 여기에 보여요.</p></div>
    </div>`,
    onOpen: (w) => {
      const ta = w.querySelector('#hi-code');
      const prev = w.querySelector('#hi-prev');
      if (mode === 'replace') { ta.value = src; setTimeout(() => draw(), 0); }
      const draw = () => {
        const h = out(w);
        prev.innerHTML = h.trim() ? h : '<p class="muted small">위에 HTML을 쓰면 여기에 보여요.</p>';
      };
      ta.addEventListener('input', debounce(draw, 250));
      ta.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return; // 탭 키로 들여쓰기 (창 밖으로 초점이 나가지 않게)
        e.preventDefault();
        const s = ta.selectionStart; const en = ta.selectionEnd;
        ta.setRangeText('  ', s, en, 'end');
      });
      w.querySelector('#hi-mode')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-m]'); if (!b) return;
        const was = mode; mode = b.dataset.m;
        w.querySelectorAll('#hi-mode [data-m]').forEach((x) => x.classList.toggle('on', x === b));
        if (mode === 'replace' && was !== 'replace' && !ta.value.trim()) ta.value = src;
        if (mode === 'insert' && was === 'replace' && ta.value === src) ta.value = '';
        draw(); ta.focus();
      });
    },
    actions: [
      { label: '취소', cls: 'ghost', value: () => null },
      { label: '적용', cls: 'primary', icon: 'check', value: (w) => {
        const h = out(w);
        if (mode === 'insert' && !h.trim()) return false;
        return { mode, html: h };
      } },
    ],
  });
}
