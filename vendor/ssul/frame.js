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
  function send(m) { m.key = key; parent.postMessage(m, '*'); }
  function height() {
    if (!root) return;
    var h = Math.ceil(root.getBoundingClientRect().height);
    if (h !== lastH) { lastH = h; send({ ssulArchive: 'h', h: h }); }
  }
  if (window.ResizeObserver) new ResizeObserver(height).observe(host);
  setInterval(height, 1000);

  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data;
    if (!m || m.ssulFrame !== 'render' || !R) return;
    key = String(m.key || '');
    var o = m.opts || {};
    var y = o.keepScroll ? window.scrollY : (+o.scroll || 0);
    root = R.mount(host, m.data, { rid: o.rid, start: o.start || '', pad: o.pad || '', edit: o.edit || '', fit: !!o.fit, owned: true });
    window.scrollTo(0, y);
    lastH = 0; height();
  });

  host.addEventListener('click', function (e) {
    var b = e.target.closest('[data-oedit]');
    if (b) { var d = host.querySelector('.ss-detail'); send({ ssulArchive: 'edit', id: d && d.getAttribute('data-cur') }); return; }
    var a = e.target.closest('a[href]');
    if (a && a.getAttribute('href').charAt(0) !== '#') { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  }, true);

  var st;
  window.addEventListener('scroll', function () { clearTimeout(st); st = setTimeout(function () { send({ ssulArchive: 's', y: window.scrollY }); }, 120); });

  send({ ssulArchive: 'ready' });
})();
