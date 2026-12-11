// 글쓰기 에디터: 본문의 사진을 눌러 고르면 네 모서리·좌우에 손잡이가 생기고, 끌어서 크기를 바꿈
// - 크기는 본문 폭에 대한 비율(style="width:NN%")로 저장 → PC·휴대폰·읽기 화면에서 같은 비율로 보임
// - 크기 표시(예: 50%)를 두 번 누르면 원래 크기로 되돌림
// - 키보드: 사진을 고른 채 Shift+←/→ 로 5%씩 줄이고 늘림
const MIN_PCT = 10;
const POS = ['nw', 'ne', 'sw', 'se', 'w', 'e'];

export function attachImageResize(area, onChange) {
  const box = document.createElement('div');
  box.className = 'img-rs';
  box.hidden = true;
  box.innerHTML = `${POS.map((p) => `<span class="img-rs-h ${p}" data-pos="${p}" aria-hidden="true"></span>`).join('')}<button type="button" class="img-rs-badge" title="두 번 누르면 원래 크기로"></button>`;
  document.body.appendChild(box);
  const badge = box.querySelector('.img-rs-badge');

  let img = null;
  let drag = null;

  const contentWidth = () => {
    const cs = getComputedStyle(area);
    return area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  };
  const curPct = () => Math.round((img.getBoundingClientRect().width / contentWidth()) * 100);
  const place = () => {
    if (!img || !area.contains(img) || img.offsetParent === null) { hide(); return; }
    const r = img.getBoundingClientRect();
    Object.assign(box.style, { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
    badge.textContent = img.style.width ? `${Math.min(100, curPct())}%` : '원래 크기';
    box.hidden = false;
  };
  const show = (el) => {
    img = el;
    place();
  };
  function hide() {
    img = null;
    box.hidden = true;
  }
  const setPct = (pct) => {
    pct = Math.max(MIN_PCT, Math.min(100, Math.round(pct)));
    img.style.width = `${pct}%`;
    img.style.height = 'auto';
    img.removeAttribute('width');
    img.removeAttribute('height');
    place();
  };

  // 사진을 누르면 고르기 (사진 전체를 선택 범위로 잡아 Delete·잘라내기도 되게)
  const onClick = (e) => {
    const el = e.target.closest?.('img');
    if (el && area.contains(el)) {
      show(el);
      const rg = document.createRange(); rg.selectNode(el);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(rg);
    } else hide();
  };
  area.addEventListener('click', onClick);
  // 글을 쓰거나 지우면 위치가 바뀌므로 다시 맞춤 (사진이 지워졌으면 숨김)
  const onInput = () => { if (img) requestAnimationFrame(place); };
  area.addEventListener('input', onInput);
  area.addEventListener('keydown', (e) => {
    if (!img) return;
    if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      setPct(Math.min(100, curPct()) + (e.key === 'ArrowRight' ? 5 : -5));
      onChange();
    } else if (e.key === 'Escape') hide();
    else if (!['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) requestAnimationFrame(place);
  });
  const onOutside = (e) => { if (img && !box.contains(e.target) && !area.contains(e.target)) hide(); };
  document.addEventListener('pointerdown', onOutside);
  const onScroll = () => { if (img && !drag) place(); };
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll);
  // 사진이 늦게 불러와지면 크기가 바뀌므로 다시 맞춤
  area.addEventListener('load', (e) => { if (e.target === img) place(); }, true);

  // 손잡이 끌기
  box.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.img-rs-h');
    if (!h || !img) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const cs = getComputedStyle(img);
    // 가운데 정렬된 사진은 양쪽으로 커지므로, 손잡이가 손가락을 따라오게 2배로 계산
    const centered = Math.abs(parseFloat(cs.marginLeft) - parseFloat(cs.marginRight)) < 2;
    drag = { pos: h.dataset.pos, x: e.clientX, w: img.getBoundingClientRect().width, cw: contentWidth(), k: centered ? 2 : 1 };
    box.classList.add('dragging');
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) * (drag.pos.includes('w') ? -1 : 1);
    setPct(((drag.w + dx * drag.k) / drag.cw) * 100);
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    box.classList.remove('dragging');
    onChange();
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('mousedown', (e) => e.preventDefault()); // 본문 선택이 풀리지 않게

  badge.addEventListener('dblclick', () => {
    if (!img) return;
    img.style.removeProperty('width');
    img.style.removeProperty('height');
    if (!img.getAttribute('style')) img.removeAttribute('style');
    place();
    onChange();
  });

  return {
    hide,
    destroy: () => {
      hide();
      box.remove();
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    },
  };
}
