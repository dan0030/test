/* O-note 썰 아카이브 미리보기 틀
 * O-note(부모 창)가 보낸 데이터로 아카이브를 그리고, 높이·스크롤·'편집' 버튼을 부모 창에 알림
 * sandbox iframe 안이라 O-note 화면·로그인 정보에는 손댈 수 없음
 */
(function () {
  'use strict';
  var R = window.SsulRender;
  var host = document.getElementById('host');
  var key = '';
  var root = null;
  var lastH = 0;
  var hearts = null; // 공동작업실 썰의 하트 { 썰id: {n, me, names, mine} }, 없으면 하트를 그리지 않음
  function send(m) { m.key = key; parent.postMessage(m, '*'); }
  function height() {
    if (!root) return;
    var h = Math.ceil(root.getBoundingClientRect().height);
    if (h !== lastH) { lastH = h; send({ ssulArchive: 'h', h: h }); }
  }
  if (window.ResizeObserver) new ResizeObserver(height).observe(host);
  setInterval(height, 1000);

  // 지금 펼친 썰 아래(목록으로 버튼 옆)에 하트 버튼을 그림
  function drawHeart() {
    var d = host.querySelector('.ss-detail'); if (!d) return;
    var b = d.querySelector('[data-oheart]');
    var id = d.getAttribute('data-cur');
    var h = hearts && id && hearts[id];
    if (!h) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('button');
      b.type = 'button'; b.className = 'ss-oedit'; b.setAttribute('data-oheart', '');
      b.style.margin = '0 12px 0 0';
      d.querySelector('.ss-back-row').insertBefore(b, d.querySelector('.ss-back'));
    }
    b.textContent = (h.me || (h.mine && h.n) ? '♥' : '♡') + (h.n || h.mine ? ' ' + h.n : ' 하트');
    b.disabled = !!h.mine;
    b.style.cursor = h.mine ? 'default' : '';
    b.style.color = h.me ? 'var(--ss-accent)' : '';
    b.setAttribute('aria-pressed', String(!!h.me));
    b.setAttribute('aria-label', '하트 ' + h.n + '개');
    b.title = h.names.length ? '하트: ' + h.names.join(', ') : (h.mine ? '아직 받은 하트가 없어요' : '하트 누르기');
  }

  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data;
    if (m && m.ssulFrame === 'hearts') { if (hearts && m.hearts) for (var k in m.hearts) hearts[k] = m.hearts[k]; drawHeart(); return; }
    if (!m || m.ssulFrame !== 'render' || !R) return;
    key = String(m.key || '');
    var o = m.opts || {};
    var y = o.keepScroll ? window.scrollY : (+o.scroll || 0);
    root = R.mount(host, m.data, { rid: o.rid, start: o.start || '', pad: o.pad || '', edit: o.edit || '', fit: !!o.fit, owned: true });
    hearts = o.hearts || null;
    var det = hearts && host.querySelector('.ss-detail');
    if (det) { new MutationObserver(drawHeart).observe(det, { attributes: true, attributeFilter: ['data-cur'] }); drawHeart(); }
    window.scrollTo(0, y);
    lastH = 0; height();
  });

  host.addEventListener('click', function (e) {
    var hb = e.target.closest('[data-oheart]');
    if (hb) { send({ ssulArchive: 'heart', id: host.querySelector('.ss-detail').getAttribute('data-cur') }); return; }
    var b = e.target.closest('[data-oedit]');
    if (b) { var d = host.querySelector('.ss-detail'); send({ ssulArchive: 'edit', id: d && d.getAttribute('data-cur') }); return; }
    var a = e.target.closest('a[href]');
    if (a && a.getAttribute('href').charAt(0) !== '#') { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  }, true);

  var st;
  window.addEventListener('scroll', function () { clearTimeout(st); st = setTimeout(function () { send({ ssulArchive: 's', y: window.scrollY }); }, 120); });

  send({ ssulArchive: 'ready' });
})();
