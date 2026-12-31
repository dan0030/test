/* =========================================================
 * 썰 백업 아카이브 — 렌더러 (dan0030/ssul 의 js/render.js 를 O-note 용으로 옮김)
 * O-note 화면 미리보기 / 독립 HTML / 티스토리 본문용 코드를
 * 모두 이 파일 하나로 만들어요. (화면과 내보내기 결과가 동일)
 * O-note 에서 바뀐 점:
 *  - 썰 본문·소개 글은 O-note 에디터로 꾸민 HTML(p.html, site.introHtml 등)을 그대로 씀
 *    (O-note 가 미리 정리한 HTML만 넘김). 예전 간단 서식(**굵게** 등) 글도 그대로 읽음
 *  - mount(): O-note 화면 안 미리보기 틀(vendor/ssul/frame.html)에 바로 그림 (인라인 스크립트 없이)
 * ========================================================= */
(function (global) {
  'use strict';

  /* ---------- 글꼴 목록 ---------- */
  var FONTS = [
    { name: 'Noto Sans KR', g: 'Noto+Sans+KR:wght@400;700', type: 'sans-serif' },
    { name: 'Nanum Gothic', g: 'Nanum+Gothic:wght@400;700;800', type: 'sans-serif' },
    { name: 'Pretendard', css: 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css', type: 'sans-serif' },
    { name: 'IBM Plex Sans KR', g: 'IBM+Plex+Sans+KR:wght@400;700', type: 'sans-serif' },
    { name: 'Gowun Dodum', g: 'Gowun+Dodum', type: 'sans-serif' },
    { name: 'Gowun Batang', g: 'Gowun+Batang:wght@400;700', type: 'serif' },
    { name: 'Nanum Myeongjo', g: 'Nanum+Myeongjo:wght@400;700;800', type: 'serif' },
    { name: 'Noto Serif KR', g: 'Noto+Serif+KR:wght@400;700', type: 'serif' },
    { name: 'Hahmlet', g: 'Hahmlet:wght@400;700', type: 'serif' },
    { name: 'Song Myung', g: 'Song+Myung', type: 'serif' },
    { name: 'Orbit', g: 'Orbit', type: 'sans-serif' },
    { name: 'Diphylleia', g: 'Diphylleia', type: 'serif' },
    { name: 'Nanum Gothic Coding', g: 'Nanum+Gothic+Coding:wght@400;700', type: 'monospace' },
    { name: 'Gaegu', g: 'Gaegu:wght@400;700', type: 'cursive' },
    { name: 'Hi Melody', g: 'Hi+Melody', type: 'cursive' },
    { name: 'Gamja Flower', g: 'Gamja+Flower', type: 'cursive' },
    { name: 'Poor Story', g: 'Poor+Story', type: 'cursive' },
    { name: 'Nanum Pen Script', g: 'Nanum+Pen+Script', type: 'cursive' },
    { name: 'Dongle', g: 'Dongle:wght@400;700', type: 'sans-serif' },
    { name: 'Jua', g: 'Jua', type: 'sans-serif' },
    { name: 'Do Hyeon', g: 'Do+Hyeon', type: 'sans-serif' }
  ];

  /* ---------- 기본 디자인 (Carrd 스타일) ---------- */
  var DEFAULT_THEME = {
    fontBody: 'Noto Sans KR',
    fontHeading: 'Noto Sans KR',
    customFontCss: '',
    baseSize: 13,
    headingSize: 14,
    postTitleSize: 18,
    lineHeight: 1.75,
    letterSpacing: 0,
    bg: '#ececec',
    bgImage: '',
    cardBg: '#ffffff',
    cardBorder: '#cccccc',
    cardRadius: 3,
    cardWidth: 508,
    cardPadding: 54,
    cardShadow: false,
    text: '#111111',
    muted: '#9a9a9a',
    accent: '#990000',
    line: '#e3e3e3',
    iconColor: '#333333',
    iconSize: 18,
    itemBg: '#ffffff',
    itemBorder: '#dddddd',
    smallRadius: 6,
    imageSize: 100,
    imagePosition: 'right', // right | left | top
    imageHoverScale: 1.08,  // 1보다 크면 확대, 작으면 축소
    imageRound: 0,
    contentAlign: 'left',
    topMargin: 130
  };

  var PRESETS = {
    carrd: { label: 'Carrd 기본 (회색/화이트)', theme: {} },
    cream: { label: '크림 레터', theme: { fontBody: 'Gowun Dodum', fontHeading: 'Gowun Batang', bg: '#efe8dd', cardBg: '#fffcf6', cardBorder: '#dcd0bf', text: '#3d352d', muted: '#a39684', accent: '#a0613b', line: '#ebe2d4', iconColor: '#5a4a3b', itemBg: '#fffcf6', itemBorder: '#e5dacb', smallRadius: 999, cardRadius: 10 } },
    night: { label: '미드나잇', theme: { bg: '#16171d', cardBg: '#1f2029', cardBorder: '#33354a', text: '#e6e4ef', muted: '#7f8197', accent: '#b9a3ff', line: '#2f3142', iconColor: '#e6e4ef', itemBg: '#252734', itemBorder: '#33354a' } },
    sakura: { label: '벚꽃', theme: { fontBody: 'Gowun Dodum', fontHeading: 'Gowun Dodum', bg: '#f6e4e8', cardBg: '#fffafb', cardBorder: '#ecc8d1', text: '#4f3940', muted: '#b296a0', accent: '#d0607f', line: '#f3dde3', iconColor: '#8a4c5e', itemBg: '#ffffff', itemBorder: '#f0d3db', smallRadius: 999, cardRadius: 14 } },
    mint: { label: '민트 노트', theme: { bg: '#e2eee9', cardBg: '#fbfefd', cardBorder: '#c4dcd2', text: '#2b3a35', muted: '#86a198', accent: '#2f8a6c', line: '#dcebe5', iconColor: '#2f5a4c', itemBg: '#ffffff', itemBorder: '#d3e6de' } },
    mono: { label: '모노 명조', theme: { fontBody: 'Nanum Myeongjo', fontHeading: 'Nanum Myeongjo', bg: '#f3f3f1', cardBg: '#ffffff', cardBorder: '#222222', text: '#1a1a1a', muted: '#8a8a8a', accent: '#1a1a1a', line: '#e6e6e6', iconColor: '#1a1a1a', smallRadius: 0, cardRadius: 0, itemBorder: '#d8d8d8' } }
  };

  /* ---------- 유틸 ---------- */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeUrl(u) {
    u = String(u || '').trim();
    if (/^(https?:)?\/\//i.test(u) || /^data:image\//i.test(u) || /^[#\/.]/.test(u) || /^mailto:/i.test(u)) return u;
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(u)) return 'https://' + u;
    return '';
  }
  function fontStack(name) {
    var f = FONTS.filter(function (x) { return x.name === name; })[0];
    var fallback = f ? f.type : 'sans-serif';
    return "'" + String(name || 'sans-serif').replace(/['";{}<>]/g, '') + "', 'Apple SD Gothic Neo', 'Malgun Gothic', " + fallback;
  }
  function fontImports(theme) {
    var names = [theme.fontBody, theme.fontHeading];
    var gfam = [], css = [];
    names.forEach(function (n) {
      var f = FONTS.filter(function (x) { return x.name === n; })[0];
      if (!f) return;
      if (f.g && gfam.indexOf(f.g) < 0) gfam.push(f.g);
      if (f.css && css.indexOf(f.css) < 0) css.push(f.css);
    });
    if (gfam.length) css.unshift('https://fonts.googleapis.com/css2?family=' + gfam.join('&family=') + '&display=swap');
    return css;
  }
  function uid() { return Math.random().toString(36).slice(2, 9); }
  function num(v, d) { v = parseFloat(v); return isNaN(v) ? d : v; }
  function color(v, d) { v = String(v || '').trim(); return /^#[0-9a-f]{3,8}$|^rgba?\([\d\s.,%]+\)$|^transparent$/i.test(v) ? v : d; }

  /* ---------- 서식 (간단한 마크업) ----------
   * **굵게**  *기울임*  __밑줄__  ~~취소선~~
   * ==강조색==  {{흐린 글씨}}  [링크](주소)  ![](이미지주소)
   * ---  (구분선)   > 인용
   */
  function inline(s) {
    s = esc(s);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      var u = safeUrl(url.replace(/&amp;/g, '&'));
      return u ? '<img src="' + esc(u) + '" alt="' + alt + '" loading="lazy">' : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, url) {
      var u = safeUrl(url.replace(/&amp;/g, '&'));
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + t + '</a>' : m;
    });
    s = s.replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([\s\S]+?)__/g, '<u>$1</u>');
    s = s.replace(/~~([\s\S]+?)~~/g, '<del>$1</del>');
    s = s.replace(/==([\s\S]+?)==/g, '<strong class="ss-accent">$1</strong>');
    s = s.replace(/\{\{([\s\S]+?)\}\}/g, '<span class="ss-muted">$1</span>');
    s = s.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>');
    return s;
  }
  function rich(text) {
    text = String(text || '').replace(/\r\n?/g, '\n');
    text = text.replace(/^[ \t]*(-{3,}|\*{3,}|={3,})[ \t]*$/gm, '\n\n\u0000HR\u0000\n\n');
    return text.split(/\n{2,}/).map(function (b) {
      if (!b.trim()) return '';
      if (b.trim() === '\u0000HR\u0000') return '<hr>';
      var lines = b.replace(/^\n+|\n+$/g, '').split('\n');
      if (lines.every(function (l) { return /^>\s?/.test(l); })) {
        return '<blockquote>' + lines.map(function (l) { return inline(l.replace(/^>\s?/, '')); }).join('<br>') + '</blockquote>';
      }
      return '<p>' + lines.map(inline).join('<br>') + '</p>';
    }).join('');
  }
  function plain(text) {
    return String(text || '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|__|~~|==|\{\{|\}\}|^>\s?|^-{3,}$/gm, '')
      .replace(/\*/g, '')
      .replace(/\s+/g, ' ').trim();
  }

  /* ---------- CSS ---------- */
  function buildCSS(t, S, mode, pad) {
    var bgImg = safeUrl(t.bgImage);
    var css = [];
    fontImports(t).forEach(function (u) { css.push("@import url('" + u + "');"); });
    if (t.customFontCss) css.push(String(t.customFontCss).replace(/<\/?style[^>]*>/gi, ''));
    var scale = num(t.imageHoverScale, 1.08);
    css.push([
      S + '{--ss-bg:' + color(t.bg, '#ececec') + ';--ss-card:' + color(t.cardBg, '#fff') + ';--ss-card-border:' + color(t.cardBorder, '#ccc') +
        ';--ss-text:' + color(t.text, '#111') + ';--ss-muted:' + color(t.muted, '#999') + ';--ss-accent:' + color(t.accent, '#900') +
        ';--ss-line:' + color(t.line, '#e3e3e3') + ';--ss-icon:' + color(t.iconColor, '#333') +
        ';--ss-item-bg:' + color(t.itemBg, '#fff') + ';--ss-item-border:' + color(t.itemBorder, '#ddd') +
        ';--ss-font:' + fontStack(t.fontBody) + ';--ss-hfont:' + fontStack(t.fontHeading) +
        ';--ss-size:' + num(t.baseSize, 13) + 'px;--ss-h-size:' + num(t.headingSize, 14) + 'px;--ss-pt-size:' + num(t.postTitleSize, 18) + 'px' +
        ';--ss-radius:' + num(t.cardRadius, 3) + 'px;--ss-s-radius:' + num(t.smallRadius, 6) + 'px;--ss-pad:' + num(t.cardPadding, 54) + 'px;' +
        'display:block;margin:0;padding:' + (pad || (mode === 'full' ? num(t.topMargin, 130) + 'px 16px 80px' : '48px 14px')) + ';' +
        'background:var(--ss-bg)' + (bgImg ? " url('" + bgImg.replace(/'/g, '%27') + "') center/cover" : '') + ';' +
        'color:var(--ss-text);font-family:var(--ss-font);font-size:var(--ss-size);line-height:' + num(t.lineHeight, 1.75) + ';letter-spacing:' + num(t.letterSpacing, 0) + 'em;' +
        'text-align:left;word-break:keep-all;overflow-wrap:anywhere;-webkit-font-smoothing:antialiased;' + (mode === 'full' ? 'min-height:100vh;' : 'border-radius:6px;') + '}',
      S + ' *,' + S + ' *::before,' + S + ' *::after{box-sizing:border-box}',
      S + ' [hidden]{display:none!important}',
      S + ' p{margin:0 0 1.15em;padding:0;font-size:inherit;line-height:inherit;color:inherit}',
      S + ' img{max-width:100%;height:auto;border:0}',
      S + ' a{color:var(--ss-accent);text-decoration:underline;text-underline-offset:2px}',
      S + ' strong{font-weight:700}',
      S + ' .ss-accent{color:var(--ss-accent)}',
      S + ' .ss-muted{color:var(--ss-muted)}',
      S + ' hr{border:0;border-top:1px solid var(--ss-line);margin:1.6em 0;height:0;background:none}',
      S + ' blockquote{margin:0 0 1.15em;padding:.2em 0 .2em 1em;border-left:3px solid var(--ss-line);color:var(--ss-muted);font-style:normal;background:none;quotes:none}',
      S + ' .ss-rich ul,' + S + ' .ss-rich ol{margin:0 0 1.15em;padding:0 0 0 1.6em;list-style:disc outside}',
      S + ' .ss-rich ol{list-style-type:decimal}',
      S + ' .ss-rich li{display:list-item;margin:.15em 0;padding:0;list-style:inherit;font-size:inherit;line-height:inherit;color:inherit}',
      S + ' .ss-rich :is(ul,ol) :is(ul,ol){margin:0}',
      S + ' .ss-rich :is(ul,ol) ul{list-style-type:circle}',
      S + ' .ss-rich :is(ul,ol) :is(ul,ol) ul{list-style-type:square}',
      S + ' blockquote::before,' + S + ' blockquote::after{content:none}',
      S + ' button{-webkit-appearance:none;appearance:none}',

      /* 카드 */
      S + ' .ss-card{position:relative;max-width:' + num(t.cardWidth, 508) + 'px;margin:0 auto;background:var(--ss-card);border:1px solid var(--ss-card-border);border-radius:var(--ss-radius);padding:var(--ss-pad);' + (t.cardShadow ? 'box-shadow:0 10px 30px rgba(0,0,0,.08);' : '') + '}',

      /* 우측 상단 아이콘 */
      S + ' .ss-icons{position:absolute;top:14px;right:14px;display:flex;gap:2px;z-index:2}',
      S + ' .ss-icon{width:' + (num(t.iconSize, 18) + 14) + 'px;height:' + (num(t.iconSize, 18) + 14) + 'px;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;border:0;border-radius:50%;background:transparent;color:var(--ss-icon);cursor:pointer;opacity:.8;transition:opacity .2s,color .2s,background .2s}',
      S + ' .ss-icon:hover{opacity:1;background:var(--ss-line)}',
      S + ' .ss-icon svg{width:' + num(t.iconSize, 18) + 'px;height:' + num(t.iconSize, 18) + 'px;display:block}',
      S + ' .ss-icon.is-active{color:var(--ss-accent);opacity:1}',
      S + ' .ss-icon.is-dim{opacity:.3}',

      /* 소개 영역 */
      S + ' .ss-intro{display:flex;gap:24px;align-items:center;margin:0}',
      S + ' .ss-intro.is-left{flex-direction:row-reverse}',
      S + ' .ss-intro.is-top{flex-direction:column-reverse;align-items:center;text-align:center}',
      S + ' .ss-intro-text{flex:1;min-width:0}',
      S + ' .ss-intro-text p:last-child{margin-bottom:0}',
      S + ' .ss-entry{flex:none;width:' + num(t.imageSize, 100) + 'px;max-width:40%;display:block;padding:0;margin:0;border:0;background:none;cursor:pointer;text-decoration:none;color:inherit;-webkit-tap-highlight-color:transparent;line-height:0}',
      S + ' .ss-intro.is-top .ss-entry{max-width:60%}',
      S + ' .ss-entry img{width:100%;height:auto;display:block;border-radius:' + num(t.imageRound, 0) + '%;transition:transform .35s cubic-bezier(.2,.8,.3,1.2)}',
      S + ' .ss-entry:hover img,' + S + ' .ss-entry:focus-visible img{transform:scale(' + scale + ')}',
      S + ' .ss-entry:active img{transform:scale(' + (scale >= 1 ? 0.97 : scale - 0.03).toFixed(3) + ')}',
      S + ' .ss-entry-text{display:inline-block;margin-top:18px;line-height:1.5;color:var(--ss-accent);font-weight:700;border-bottom:1px solid currentColor}',
      S + ' .ss-entry-hint{display:block;line-height:1.4;margin-top:8px;font-size:.8em;color:var(--ss-muted);text-align:center}',

      /* 섹션 */
      S + ' .ss-section{padding:34px 0 0;margin:0}',
      S + ' .ss-h{font-family:var(--ss-hfont);font-size:var(--ss-h-size);font-weight:700;color:var(--ss-accent);margin:0 0 18px;padding:0;line-height:1.4;border:0;background:none}',
      S + ' .ss-h::before,' + S + ' .ss-h::after{content:none;display:none}',
      S + ' .ss-back-row{display:flex;justify-content:flex-end;margin:22px 0 0}',
      S + ' .ss-back{width:26px;height:26px;border-radius:50%;border:1.5px solid var(--ss-text);background:transparent;color:var(--ss-text);display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;opacity:.85;transition:opacity .2s}',
      S + ' .ss-back:hover{opacity:.5}',
      S + ' .ss-back svg{width:12px;height:12px;display:block}',
      S + ' .ss-rich{text-align:' + (t.contentAlign || 'left') + '}',

      /* 카테고리 / 도구 */
      S + ' .ss-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px;padding:0;list-style:none}',
      S + ' .ss-chip{font-family:inherit;font-size:.88em;line-height:1.4;padding:.35em .9em;margin:0;border:1px solid var(--ss-item-border);border-radius:var(--ss-s-radius);background:transparent;color:var(--ss-text);cursor:pointer;transition:all .15s}',
      S + ' .ss-chip:hover{border-color:var(--ss-muted)}',
      S + ' .ss-chip.is-active{border-color:var(--ss-accent);color:var(--ss-accent);font-weight:700}',
      S + ' .ss-chip small{font-size:.85em;color:var(--ss-muted);margin-left:3px;font-weight:400}',
      S + ' .ss-toolbar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 12px;font-size:.88em;color:var(--ss-muted)}',
      S + ' .ss-tools{display:flex;align-items:center;gap:6px}',
      S + ' .ss-select,' + S + ' .ss-input{font-family:inherit;font-size:.92em;color:var(--ss-text);background:var(--ss-item-bg);border:1px solid var(--ss-item-border);border-radius:calc(var(--ss-s-radius) * .7);padding:.45em .7em;margin:0;outline:none;height:auto;line-height:1.4;box-shadow:none}',
      S + ' .ss-select:focus,' + S + ' .ss-input:focus{border-color:var(--ss-accent)}',
      S + ' .ss-vt{display:inline-flex;border:1px solid var(--ss-item-border);border-radius:calc(var(--ss-s-radius) * .7);overflow:hidden}',
      S + ' .ss-vt button{border:0;background:transparent;color:var(--ss-muted);padding:.4em .6em;margin:0;cursor:pointer;display:flex;align-items:center}',
      S + ' .ss-vt button.is-active{background:var(--ss-text);color:var(--ss-card)}',
      S + ' .ss-vt svg{width:13px;height:13px;display:block}',
      S + ' .ss-active-tag{display:inline-flex;align-items:center;gap:4px;color:var(--ss-accent);font-weight:700;cursor:pointer;background:none;border:0;padding:0;font:inherit}',

      /* 썰 목록 */
      S + ' .ss-posts{display:grid;gap:10px;margin:0;padding:0}',
      S + ' .ss-posts.is-card{grid-template-columns:repeat(auto-fill,minmax(180px,1fr))}',
      S + ' .ss-post{display:block;margin:0;padding:0;border:1px solid var(--ss-item-border);border-radius:calc(var(--ss-s-radius) * 1.2);background:var(--ss-item-bg);transition:border-color .15s}',
      S + ' .ss-post:hover{border-color:var(--ss-muted)}',
      S + ' .ss-post>summary{display:block;list-style:none;cursor:pointer;padding:14px 16px;outline:none}',
      S + ' .ss-post>summary::-webkit-details-marker{display:none}',
      S + ' .ss-post>summary::marker{content:""}',
      S + ' .ss-meta{display:flex;flex-wrap:wrap;gap:2px 8px;font-size:.82em;color:var(--ss-muted);margin:0 0 4px;line-height:1.5}',
      S + ' .ss-meta .ss-cat{color:var(--ss-accent);font-weight:700}',
      S + ' .ss-pin{color:var(--ss-accent)}',
      S + ' .ss-post-title{font-family:var(--ss-hfont);font-size:1.08em;font-weight:700;color:var(--ss-text);margin:0 0 6px;padding:0;line-height:1.45;border:0;background:none}',
      S + ' .ss-post-title::before,' + S + ' .ss-post-title::after{content:none;display:none}',
      S + ' .ss-excerpt{font-size:.92em;color:var(--ss-muted);margin:0 0 8px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}',
      S + ' .ss-tags{display:flex;flex-wrap:wrap;gap:2px 8px;margin:0;line-height:1.5}',
      S + ' .ss-tag{font-size:.82em;color:var(--ss-accent);cursor:pointer;background:none;border:0;padding:0;font-family:inherit}',
      S + ' .ss-tag:hover{text-decoration:underline}',
      S + ' .ss-posts.is-list{gap:0;border-top:1px solid var(--ss-line)}',
      S + ' .ss-posts.is-list .ss-post{border:0;border-bottom:1px solid var(--ss-line);border-radius:0;background:transparent}',
      S + ' .ss-posts.is-list .ss-post>summary{padding:12px 2px}',
      S + ' .ss-posts.is-list .ss-excerpt{-webkit-line-clamp:1;margin-bottom:4px}',
      S + ' .ss-posts.is-list .ss-post:hover .ss-post-title{color:var(--ss-accent)}',
      S + ' .ss-post-body{padding:4px 16px 16px;border-top:1px dashed var(--ss-line)}',
      S + ' .ss-post-body>:first-child{margin-top:12px}',
      S + '.is-js .ss-post-body{display:none}',
      S + ':not(.is-js) .ss-js-only{display:none!important}',
      S + ' .ss-empty{text-align:center;color:var(--ss-muted);padding:28px 0;margin:0}',
      S + ' .ss-count{font-size:.88em;color:var(--ss-muted);margin:0 0 10px}',

      /* 페이지 번호 */
      S + ' .ss-pager{display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:4px;margin:20px 0 0;padding:0}',
      S + ' .ss-pager button{min-width:28px;height:28px;padding:0 6px;margin:0;border:1px solid transparent;border-radius:var(--ss-s-radius);background:transparent;color:var(--ss-muted);font-family:inherit;font-size:.9em;line-height:1;cursor:pointer;transition:all .15s}',
      S + ' .ss-pager button:hover:not(:disabled){color:var(--ss-text);border-color:var(--ss-item-border)}',
      S + ' .ss-pager button.is-active{color:var(--ss-accent);font-weight:700;border-color:var(--ss-accent)}',
      S + ' .ss-pager button:disabled{opacity:.3;cursor:default}',
      S + ' .ss-pager .ss-gap{color:var(--ss-muted);padding:0 2px}',

      /* 검색 */
      S + ' .ss-search{display:flex;gap:6px;margin:0 0 12px}',
      S + ' .ss-search .ss-input{flex:1;min-width:0}',
      S + ' .ss-tagcloud{display:flex;flex-wrap:wrap;gap:2px 10px;margin:0 0 18px;line-height:1.6}',
      S + ' .ss-results{margin:0;padding:0;list-style:none;border-top:1px solid var(--ss-line)}',
      S + ' .ss-result{margin:0;padding:12px 2px;border-bottom:1px solid var(--ss-line);cursor:pointer;list-style:none}',
      S + ' .ss-result:hover .ss-post-title{color:var(--ss-accent)}',
      S + ' .ss-result .ss-excerpt{-webkit-line-clamp:2}',
      S + ' mark{background:transparent;color:var(--ss-accent);font-weight:700;padding:0}',

      /* 상세 */
      S + ' .ss-d-title{font-family:var(--ss-hfont);font-size:var(--ss-pt-size);font-weight:700;color:var(--ss-text);margin:4px 0 8px;padding:0;line-height:1.4;border:0;background:none}',
      S + ' .ss-d-title::before,' + S + ' .ss-d-title::after{content:none;display:none}',
      S + ' .ss-d-content{margin-top:22px}',
      S + ' .ss-sub{font-family:var(--ss-hfont);font-size:1.02em;font-weight:700;color:var(--ss-accent);margin:1.6em 0 .6em;padding:0;line-height:1.45;border:0;background:none}',
      S + ' .ss-rich>.ss-sub:first-child{margin-top:0}',
      S + ' .ss-oedit{margin:0 auto 0 0;padding:.3em .9em;border:1px solid var(--ss-item-border);border-radius:var(--ss-s-radius);background:transparent;color:var(--ss-muted);font:inherit;font-size:.85em;cursor:pointer}',
      S + ' .ss-oedit:hover{color:var(--ss-accent);border-color:var(--ss-accent)}',
      S + ' .ss-d-content img{display:block;margin:0 auto 1.15em}',
      S + ' .ss-d-nav{display:flex;justify-content:space-between;gap:10px;margin:26px 0 0;font-size:.9em}',
      S + ' .ss-d-nav button{background:none;border:0;padding:0;margin:0;color:var(--ss-muted);cursor:pointer;font:inherit;text-align:left;max-width:48%}',
      S + ' .ss-d-nav button:last-child{text-align:right;margin-left:auto}',
      S + ' .ss-d-nav button:hover{color:var(--ss-accent)}',

      '@media (max-width:560px){' +
        S + '{padding:' + (mode === 'full' ? '28px 10px 40px' : '24px 8px') + '}' +
        S + ' .ss-card{padding:52px 22px 28px}' +
        S + ' .ss-icons{top:8px;right:8px}' +
        S + ' .ss-intro{gap:14px}' +
        S + ' .ss-posts.is-card{grid-template-columns:1fr 1fr}' +
      '}',
      '@media (max-width:380px){' + S + ' .ss-posts.is-card{grid-template-columns:1fr}}'
    ].join('\n'));
    return css.join('\n');
  }

  /* ---------- 아이콘 ---------- */
  var ICON_BACK = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg>';
  var ICON_CARD = '<svg viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><rect x="1" y="1" width="5" height="5" rx="1"/><rect x="8" y="1" width="5" height="5" rx="1"/><rect x="1" y="8" width="5" height="5" rx="1"/><rect x="8" y="8" width="5" height="5" rx="1"/></svg>';
  var ICON_LIST = '<svg viewBox="0 0 14 14" fill="currentColor" aria-hidden="true"><rect x="1" y="2" width="12" height="2" rx="1"/><rect x="1" y="6" width="12" height="2" rx="1"/><rect x="1" y="10" width="12" height="2" rx="1"/></svg>';
  var ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/></svg>';
  var ICON_HOME = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/></svg>';

  /* ---------- 본문 HTML ---------- */
  function catName(data, id) {
    var c = (data.categories || []).filter(function (x) { return x.id === id; })[0];
    return c ? c.name : '미분류';
  }

  function postHTML(data, p, noBody) {
    var tags = (p.tags || []).filter(Boolean);
    var cat = (data.categories || []).some(function (c) { return c.id === p.category; }) ? p.category : '';
    var excerpt = p.summary ? p.summary : (p.text != null ? String(p.text).replace(/\s+/g, ' ').trim() : plain(p.content)).slice(0, 120);
    var meta = '<div class="ss-meta"><span class="ss-cat">' + esc(catName(data, p.category)) + '</span>' +
      (p.date ? '<span class="ss-date">' + esc(p.date) + '</span>' : '') +
      (p.pinned ? '<span class="ss-pin">★ 고정</span>' : '') + '</div>';
    return '<details class="ss-post" data-id="' + esc(p.id) + '" data-title="' + esc(p.title) + '" data-cat="' + esc(cat) + '" data-date="' + esc(p.date || '') + '" data-tags="' + esc(tags.join('|')) + '"' + (p.pinned ? ' data-pinned=""' : '') + '>' +
      '<summary>' + meta +
      '<h3 class="ss-post-title">' + esc(p.title || '(제목 없음)') + '</h3>' +
      (excerpt ? '<p class="ss-excerpt">' + esc(excerpt) + '</p>' : '') +
      (tags.length ? '<div class="ss-tags">' + tags.map(function (t) { return '<span class="ss-tag" data-tag="' + esc(t) + '">#' + esc(t) + '</span>'; }).join('') + '</div>' : '') +
      '</summary><div class="ss-post-body ss-rich">' + (noBody ? '' : p.html != null ? String(p.html) : rich(p.content)) + '</div></details>';
  }

  function sortedPosts(data) {
    var sort = (data.site && data.site.defaultSort) || 'new';
    return (data.posts || []).map(function (p, i) { return { p: p, i: i }; }).sort(function (a, b) {
      if (!!b.p.pinned - !!a.p.pinned) return !!b.p.pinned - !!a.p.pinned;
      if (sort === 'title') return String(a.p.title).localeCompare(String(b.p.title), 'ko');
      var d = String(a.p.date || '').localeCompare(String(b.p.date || ''));
      if (d) return sort === 'old' ? d : -d;
      return a.i - b.i;
    }).map(function (x) { return x.p; });
  }

  function listSection(data, rid, noBody) {
    var site = data.site, L = site.list || {}, posts = data.posts || [];
    var counts = {}, hasUncat = false;
    posts.forEach(function (p) {
      var c = p.category || '';
      if (!(data.categories || []).some(function (x) { return x.id === c; })) { c = ''; hasUncat = true; }
      counts[c] = (counts[c] || 0) + 1;
    });
    var cats = (data.categories || []).filter(function (c) { return counts[c.id] || site.showEmptyCategories; });
    var chips = '<div class="ss-chips ss-js-only"><button type="button" class="ss-chip is-active" data-cat="*">전체<small>' + posts.length + '</small></button>' +
      cats.map(function (c) { return '<button type="button" class="ss-chip" data-cat="' + esc(c.id) + '">' + esc(c.name) + '<small>' + (counts[c.id] || 0) + '</small></button>'; }).join('') +
      (hasUncat ? '<button type="button" class="ss-chip" data-cat="">미분류<small>' + counts[''] + '</small></button>' : '') + '</div>';
    var view = site.defaultView === 'list' ? 'list' : 'card';
    var toolbar = '<div class="ss-toolbar ss-js-only"><span><span class="ss-result-count"></span> <button type="button" class="ss-active-tag" hidden></button></span>' +
      '<span class="ss-tools"><select class="ss-select ss-sort" aria-label="정렬">' +
      '<option value="new">최신순</option><option value="old">오래된순</option><option value="title">제목순</option></select>' +
      '<span class="ss-vt"><button type="button" data-view="card" aria-label="카드형"' + (view === 'card' ? ' class="is-active"' : '') + '>' + ICON_CARD + '</button>' +
      '<button type="button" data-view="list" aria-label="리스트형"' + (view === 'list' ? ' class="is-active"' : '') + '>' + ICON_LIST + '</button></span></span></div>';
    return '<section class="ss-section" id="' + rid + '-list" data-section="list">' +
      (L.title ? '<h2 class="ss-h">' + esc(L.title) + '</h2>' : '') +
      (L.html ? '<div class="ss-rich">' + L.html + '</div>' : L.content ? '<div class="ss-rich">' + rich(L.content) + '</div>' : '') + chips + toolbar +
      '<div class="ss-posts is-' + view + '">' + sortedPosts(data).map(function (p) { return postHTML(data, p, noBody); }).join('') + '</div>' +
      '<p class="ss-empty"' + (posts.length ? ' hidden' : '') + '>아직 백업된 썰이 없어요.</p>' +
      '<nav class="ss-pager ss-js-only" aria-label="페이지"></nav></section>';
  }

  function searchSection(data, rid) {
    var site = data.site, Q = site.search || {}, posts = data.posts || [];
    var tagCount = {};
    posts.forEach(function (p) { (p.tags || []).forEach(function (tg) { if (tg) tagCount[tg] = (tagCount[tg] || 0) + 1; }); });
    var tagList = Object.keys(tagCount).sort(function (a, b) { return tagCount[b] - tagCount[a] || a.localeCompare(b, 'ko'); });
    return '<section class="ss-section ss-js-only" id="' + rid + '-search" data-section="search" hidden>' +
      (Q.title ? '<h2 class="ss-h">' + esc(Q.title) + '</h2>' : '') +
      (Q.html ? '<div class="ss-rich">' + Q.html + '</div>' : Q.content ? '<div class="ss-rich">' + rich(Q.content) + '</div>' : '') +
      '<div class="ss-search"><select class="ss-select ss-scope" aria-label="검색 범위"><option value="all">전체</option><option value="title">제목</option><option value="body">내용</option><option value="tag">태그</option></select>' +
      '<input type="search" class="ss-input ss-q" placeholder="' + esc(site.searchPlaceholder || '제목, 내용, #태그로 검색') + '" aria-label="검색어"></div>' +
      (tagList.length && site.showTagCloud !== false ? '<div class="ss-tagcloud">' + tagList.map(function (tg) { return '<span class="ss-tag" data-tag="' + esc(tg) + '">#' + esc(tg) + ' <span class="ss-muted">' + tagCount[tg] + '</span></span>'; }).join('') + '</div>' : '') +
      '<p class="ss-count ss-search-count"></p><ul class="ss-results"></ul><nav class="ss-pager ss-search-pager" aria-label="검색 결과 페이지"></nav></section>';
  }

  function bodyHTML(data, rid, bridge) {
    var site = data.site || {};
    var t = data.theme || {};
    var img = safeUrl(site.image);
    var pos = img ? (t.imagePosition === 'left' || t.imagePosition === 'top' ? t.imagePosition : 'right') : 'none';
    var entryLabel = site.entryText || '썰 목록 보기';
    var entry = img
      ? '<a class="ss-entry" href="#' + rid + '-list" data-go="list" aria-label="' + esc(entryLabel) + '" title="' + esc(entryLabel) + '"><img src="' + esc(img) + '" alt="' + esc(entryLabel) + '">' +
        (site.imageHint ? '<span class="ss-entry-hint">' + esc(site.imageHint) + '</span>' : '') + '</a>'
      : '<a class="ss-entry-text" href="#' + rid + '-list" data-go="list">' + esc(entryLabel) + ' ›</a>';
    var intro = '<header class="ss-intro is-' + pos + '"><div class="ss-intro-text"><div class="ss-rich">' + (site.introHtml != null ? String(site.introHtml) : rich(site.intro)) + '</div>' + (img ? '' : entry) + '</div>' +
      (img ? entry : '') + '</header>';
    var icons = '<div class="ss-icons ss-js-only">' +
      '<button type="button" class="ss-icon ss-icon-search" data-go="search" aria-label="검색" title="검색">' + ICON_SEARCH + '</button>' +
      '<button type="button" class="ss-icon ss-icon-home" data-go="home" aria-label="표지로" title="표지로">' + ICON_HOME + '</button></div>';
    var detail = '<section class="ss-section ss-detail ss-js-only" data-section="__detail" hidden>' +
      '<div class="ss-meta ss-d-meta"></div><h2 class="ss-d-title"></h2><div class="ss-tags ss-d-tags"></div>' +
      '<div class="ss-d-content ss-rich"></div><div class="ss-d-nav"><button type="button" data-nav="prev"></button><button type="button" data-nav="next"></button></div>' +
      '<div class="ss-back-row">' + (bridge && bridge.edit ? '<button type="button" class="ss-oedit" data-oedit>' + esc(bridge.edit) + '</button>' : '') +
      '<button type="button" class="ss-back" data-go="__back" aria-label="목록으로" title="목록으로">' + ICON_BACK + '</button></div></section>';
    return '<div class="ss-card">' + icons + intro + listSection(data, rid, bridge && bridge.noBody) + searchSection(data, rid) + detail + '</div>';
  }

  /* ---------- 실행 스크립트 (내보낸 페이지 안에서 동작) ---------- */
  function ssulRuntime(root, opts) {
    opts = opts || {};
    root.className += ' is-js';
    function $(s, el) { return (el || root).querySelector(s); }
    function $$(s, el) { return Array.prototype.slice.call((el || root).querySelectorAll(s)); }
    function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function low(s) { return String(s || '').toLowerCase(); }
    function flat(html) {
      var d = document.createElement('div');
      d.innerHTML = String(html).replace(/<br\s*\/?>|<\/(p|blockquote|div|li)>|<[uo]l>|<hr\s*\/?>/gi, ' ');
      return (d.textContent || '').replace(/\s+/g, ' ');
    }

    var PER = parseInt(root.getAttribute('data-per'), 10) || 0;
    var sections = $$('.ss-section');
    var listSec = $('[data-section="list"]'), searchSec = $('[data-section="search"]'), det = $('.ss-detail');
    var postsBox = $('.ss-posts');
    var iconSearch = $('.ss-icon-search'), iconHome = $('.ss-icon-home');
    // 검색용 본문 글자는 처음 검색할 때 만듦 (썰이 많을 때 처음 열리는 속도를 늦추지 않도록). O-note 화면에서는 미리 받은 글자를 씀
    var texts = opts.texts || null;
    var items = $$('.ss-post').map(function (el, i) {
      var id = el.getAttribute('data-id');
      var it = {
        el: el, i: i, id: id,
        title: el.getAttribute('data-title') || '', cat: el.getAttribute('data-cat') || '',
        date: el.getAttribute('data-date') || '', pinned: el.hasAttribute('data-pinned'),
        tags: (el.getAttribute('data-tags') || '').split('|').filter(Boolean)
      };
      var txt = null;
      Object.defineProperty(it, 'text', { get: function () {
        if (txt == null) {
          if (texts && texts[id] != null) txt = String(texts[id]);
          else { var body = $('.ss-post-body', el); txt = body ? flat(body.innerHTML) : ''; }
        }
        return txt;
      } });
      return it;
    });
    var st = { cat: '*', tag: '', sort: root.getAttribute('data-sort') || 'new', section: '', from: 'list', prev: '', page: 1, spage: 1, visible: items.slice() };
    var lastResults = [];

    function scrollTo(el) {
      var r = (el || root).getBoundingClientRect();
      if (r.top < 0) window.scrollTo(0, window.pageYOffset + r.top - 10);
    }
    function show(name, opt) {
      opt = opt || {};
      if (name === 'home') name = '';
      if (name !== st.section) st.prev = st.section;
      if (name === 'list' || name === 'search') st.from = name;
      st.section = name;
      sections.forEach(function (s) { s.hidden = s.getAttribute('data-section') !== name; });
      if (iconSearch) iconSearch.classList.toggle('is-active', name === 'search');
      if (iconHome) iconHome.classList.toggle('is-dim', !name);
      if (opts.hash && !opt.fromHash) {
        var h = name === '__detail' ? '#post-' + opt.post : (name ? '#' + name : '');
        if (location.hash !== h) { try { history.pushState(null, '', h || location.pathname + location.search); } catch (e) {} }
      }
      if (!opt.noScroll) scrollTo(name && name !== 'search' ? root.querySelector('[data-section="' + name + '"]') : root);
      if (name === 'search' && !opt.noFocus) { var q = $('.ss-q'); if (q) try { q.focus({ preventScroll: true }); } catch (e) {} }
    }

    /* 페이지 번호 */
    function pager(box, total, page, onGo) {
      if (!box) return;
      var pages = PER ? Math.ceil(total / PER) : 1;
      if (pages <= 1) { box.innerHTML = ''; box.hidden = true; return; }
      box.hidden = false;
      var nums = [], w = 2;
      for (var n = 1; n <= pages; n++) {
        if (n === 1 || n === pages || Math.abs(n - page) <= w) nums.push(n);
        else if (nums[nums.length - 1] !== 0) nums.push(0);
      }
      box.innerHTML = '<button type="button" data-page="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + ' aria-label="이전 페이지">‹</button>' +
        nums.map(function (n) { return n ? '<button type="button" data-page="' + n + '"' + (n === page ? ' class="is-active" aria-current="page"' : '') + '>' + n + '</button>' : '<span class="ss-gap">…</span>'; }).join('') +
        '<button type="button" data-page="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + ' aria-label="다음 페이지">›</button>';
      box.onclick = function (e) {
        var b = e.target.closest('[data-page]'); if (!b || b.disabled) return;
        e.stopPropagation(); onGo(parseInt(b.getAttribute('data-page'), 10));
      };
    }
    function clampPage(p, total) { var max = PER ? Math.max(1, Math.ceil(total / PER)) : 1; return Math.min(Math.max(1, p || 1), max); }

    /* 목록 필터 */
    function cmp(a, b) {
      if (b.pinned !== a.pinned) return b.pinned - a.pinned;
      if (st.sort === 'title') return a.title.localeCompare(b.title, 'ko');
      var d = a.date.localeCompare(b.date);
      if (d) return st.sort === 'old' ? d : -d;
      return a.i - b.i;
    }
    function applyList() {
      if (!postsBox) return;
      st.visible = [];
      items.slice().sort(cmp).forEach(function (it) {
        var ok = (st.cat === '*' || it.cat === st.cat) && (!st.tag || it.tags.some(function (t) { return low(t) === low(st.tag); }));
        postsBox.appendChild(it.el);
        it.el.hidden = true;
        if (ok) st.visible.push(it);
      });
      st.page = clampPage(st.page, st.visible.length);
      st.visible.forEach(function (it, i) { it.el.hidden = PER ? Math.floor(i / PER) + 1 !== st.page : false; });
      pager($('.ss-pager', listSec), st.visible.length, st.page, function (p) { st.page = p; applyList(); scrollTo(postsBox); });
      var c = $('.ss-result-count'); if (c) c.textContent = st.visible.length + '편';
      var at = $('.ss-active-tag');
      if (at) { at.hidden = !st.tag; at.textContent = st.tag ? '#' + st.tag + ' ✕' : ''; }
      var em = listSec && $('.ss-empty', listSec);
      if (em) { em.hidden = st.visible.length > 0; em.textContent = items.length ? '조건에 맞는 썰이 없어요.' : '아직 백업된 썰이 없어요.'; }
      $$('.ss-chip').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-cat') === st.cat); });
    }

    /* 검색 */
    var qEl = $('.ss-q'), scopeEl = $('.ss-scope'), resBox = $('.ss-results'), resCount = $('.ss-search-count');
    function hl(text, terms) {
      var s = esc(text);
      terms.forEach(function (t) {
        if (!t) return;
        var re = new RegExp('(' + esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
        s = s.replace(re, '<mark>$1</mark>');
      });
      return s;
    }
    function snippet(text, terms) {
      var t = text.replace(/\s+/g, ' ').trim(), lt = low(t), pos = -1;
      terms.some(function (w) { pos = lt.indexOf(w); return pos >= 0; });
      if (pos < 0) return t.slice(0, 90);
      var start = Math.max(0, pos - 30);
      return (start ? '…' : '') + t.slice(start, start + 110);
    }
    function applySearch(keepPage) {
      if (!resBox) return;
      var q = low(qEl.value).trim(), scope = scopeEl.value;
      var raw = q.split(/\s+/).filter(Boolean);
      var sp = $('.ss-search-pager');
      if (!keepPage) st.spage = 1;
      if (!raw.length) { resBox.innerHTML = ''; resCount.textContent = '검색어를 입력하거나 태그를 눌러 보세요.'; lastResults = []; pager(sp, 0, 1); return; }
      var terms = raw.map(function (w) { return w.charAt(0) === '#' ? w.slice(1) : w; }).filter(Boolean);
      lastResults = items.slice().sort(cmp).filter(function (it) {
        return raw.every(function (w) {
          var tagOnly = w.charAt(0) === '#'; if (tagOnly) w = w.slice(1); if (!w) return true;
          var inTag = it.tags.some(function (t) { return low(t).indexOf(w) >= 0; });
          if (tagOnly || scope === 'tag') return inTag;
          var inTitle = low(it.title).indexOf(w) >= 0, inBody = low(it.text).indexOf(w) >= 0;
          if (scope === 'title') return inTitle;
          if (scope === 'body') return inBody;
          return inTitle || inBody || inTag;
        });
      });
      st.spage = clampPage(st.spage, lastResults.length);
      var shown = PER ? lastResults.slice((st.spage - 1) * PER, st.spage * PER) : lastResults;
      resCount.textContent = '검색 결과 ' + lastResults.length + '편';
      resBox.innerHTML = shown.map(function (it) {
        var meta = $('.ss-meta', it.el);
        return '<li class="ss-result" data-open="' + esc(it.id) + '" tabindex="0">' + (meta ? meta.outerHTML : '') +
          '<h3 class="ss-post-title">' + hl(it.title, terms) + '</h3><p class="ss-excerpt">' + hl(snippet(it.text, terms), terms) + '</p>' +
          (it.tags.length ? '<div class="ss-tags">' + it.tags.map(function (t) { return '<span class="ss-tag" data-tag="' + esc(t) + '">' + hl('#' + t, terms) + '</span>'; }).join('') + '</div>' : '') + '</li>';
      }).join('') || '<li class="ss-empty" style="list-style:none">검색 결과가 없어요.</li>';
      pager(sp, lastResults.length, st.spage, function (p) { st.spage = p; applySearch(true); scrollTo(resBox); });
    }

    /* 상세 보기 */
    var curList = [];
    function byId(id) { for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i]; return null; }
    function openPost(id, opt) {
      var it = byId(id); if (!it || !det) return;
      curList = st.from === 'search' && lastResults.length ? lastResults : st.visible;
      if (curList.indexOf(it) < 0) { st.from = 'list'; curList = items.slice().sort(cmp); }
      var meta = $('.ss-meta', it.el), tags = $('.ss-tags', it.el), body = $('.ss-post-body', it.el);
      $('.ss-d-meta', det).innerHTML = meta ? meta.innerHTML : '';
      $('.ss-d-title', det).textContent = it.title;
      $('.ss-d-tags', det).innerHTML = tags ? tags.innerHTML : '';
      $('.ss-d-content', det).innerHTML = opts.bodies && opts.bodies[id] != null ? opts.bodies[id] : body ? body.innerHTML : '';
      var idx = curList.indexOf(it), prev = curList[idx - 1], next = curList[idx + 1];
      var pb = $('[data-nav="prev"]', det), nb = $('[data-nav="next"]', det);
      pb.hidden = !prev; nb.hidden = !next;
      if (prev) { pb.textContent = '‹ ' + prev.title; pb.setAttribute('data-id', prev.id); }
      if (next) { nb.textContent = next.title + ' ›'; nb.setAttribute('data-id', next.id); }
      // 목록으로 돌아갔을 때 이 썰이 있는 페이지가 보이도록
      if (PER && idx >= 0) {
        if (st.from === 'search') { st.spage = Math.floor(idx / PER) + 1; applySearch(true); }
        else if (st.visible.indexOf(it) >= 0) { st.page = Math.floor(st.visible.indexOf(it) / PER) + 1; applyList(); }
      }
      det.setAttribute('data-cur', id);
      show('__detail', { post: id, fromHash: opt && opt.fromHash, noScroll: opt && opt.noScroll });
    }

    /* 이벤트 */
    root.addEventListener('click', function (e) {
      var t = e.target, el;
      if ((el = t.closest('[data-tag]')) && root.contains(el)) {
        e.preventDefault(); e.stopPropagation();
        var tg = el.getAttribute('data-tag');
        if (el.closest('.ss-tagcloud') && qEl) { qEl.value = '#' + tg; applySearch(); return; }
        if (listSec) { st.tag = tg; st.cat = '*'; st.page = 1; applyList(); show('list'); }
        return;
      }
      if ((el = t.closest('.ss-active-tag'))) { st.tag = ''; st.page = 1; applyList(); return; }
      if ((el = t.closest('[data-go]')) && root.contains(el)) {
        e.preventDefault();
        var g = el.getAttribute('data-go');
        if (g === '__back') g = st.from || 'list';
        else if (g === 'search' && st.section === 'search') g = st.prev && st.prev !== 'search' ? st.prev : '';
        if (g === '__detail') g = st.from || 'list';
        show(g);
        return;
      }
      if ((el = t.closest('.ss-chip'))) { st.cat = el.getAttribute('data-cat'); st.tag = ''; st.page = 1; applyList(); return; }
      if ((el = t.closest('.ss-vt button'))) {
        var v = el.getAttribute('data-view');
        postsBox.className = 'ss-posts is-' + v;
        $$('.ss-vt button').forEach(function (b) { b.classList.toggle('is-active', b === el); });
        return;
      }
      if ((el = t.closest('.ss-post>summary'))) { e.preventDefault(); openPost(el.parentNode.getAttribute('data-id')); return; }
      if ((el = t.closest('[data-open]'))) { openPost(el.getAttribute('data-open')); return; }
      if ((el = t.closest('[data-nav]'))) { openPost(el.getAttribute('data-id')); return; }
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.hasAttribute && e.target.hasAttribute('data-open')) openPost(e.target.getAttribute('data-open'));
      if (e.key === 'Escape' && st.section === '__detail') show(st.from || 'list');
    });
    var sortEl = $('.ss-sort');
    if (sortEl) { sortEl.value = st.sort; sortEl.addEventListener('change', function () { st.sort = sortEl.value; st.page = 1; applyList(); }); }
    if (qEl) { qEl.addEventListener('input', function () { applySearch(); }); scopeEl.addEventListener('change', function () { applySearch(); }); }

    function route() {
      var h = decodeURIComponent(location.hash.slice(1));
      if (h.indexOf('post-') === 0 && byId(h.slice(5))) openPost(h.slice(5), { fromHash: true, noScroll: true });
      else show(h === 'list' || h === 'search' ? h : '', { fromHash: true, noScroll: true, noFocus: true });
    }

    applyList(); applySearch();
    if (opts.hash) { window.addEventListener('popstate', route); route(); }
    else if (opts.start && opts.start.indexOf('post:') === 0) { openPost(opts.start.slice(5), { noScroll: true }); }
    else show(opts.start || '', { noScroll: true, noFocus: true });
  }

  /* ---------- 데이터 정리 ---------- */
  function normalize(d) {
    d = d || {};
    d.site = d.site || {};
    d.theme = Object.assign({}, DEFAULT_THEME, d.theme || {});
    d.categories = Array.isArray(d.categories) ? d.categories : [];
    d.posts = Array.isArray(d.posts) ? d.posts : [];
    var s = d.site;
    // 이전 버전(메뉴 버튼) 데이터 옮기기
    if (Array.isArray(s.menu)) {
      s.menu.forEach(function (m) {
        if (m.type === 'list' && !s.list) s.list = { title: m.title || '', content: m.content || '' };
        if (m.type === 'search' && !s.search) s.search = { title: m.title || '', content: m.content || '' };
      });
      delete s.menu;
    }
    delete s.footer;
    if (d.theme.imagePosition === 'none') d.theme.imagePosition = 'right';
    if (!s.list) s.list = { title: '썰 목록', content: '' };
    if (!s.search) s.search = { title: '썰 검색', content: '' };
    if (s.perPage == null) s.perPage = 10;
    if (s.entryText == null) s.entryText = '썰 목록 보기';
    d.posts.forEach(function (p) { if (!p.id) p.id = uid(); if (!Array.isArray(p.tags)) p.tags = String(p.tags || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); });
    return d;
  }

  /* ---------- 최종 HTML ----------
   * mode: 'full'    — 독립 HTML 파일 (주소창 #해시로 섹션 이동)
   *       'snippet' — 티스토리/블로그 본문에 붙여넣는 코드
   *       'preview' — 빌더 미리보기
   */
  function renderSite(input, options) {
    options = options || {};
    var data = normalize(JSON.parse(JSON.stringify(input || {})));
    var mode = options.mode || 'full';
    var rid = 'ssul-' + (options.rid || (data.site.rid) || uid());
    var S = '#' + rid;
    var css = buildCSS(data.theme, S, mode === 'snippet' ? 'snippet' : 'full', options.pad);
    var body = bodyHTML(data, rid, null);
    var rootAttrs = 'id="' + rid + '" class="ss-root" data-sort="' + esc(data.site.defaultSort || 'new') + '" data-per="' + Math.max(0, parseInt(data.site.perPage, 10) || 0) + '"';
    var runOpts = { hash: mode === 'full' };
    if (mode === 'preview') runOpts.start = options.start || '';
    var script = '<script>(function(){var r=document.getElementById(' + JSON.stringify(rid) + ');if(!r||r.getAttribute("data-ready"))return;r.setAttribute("data-ready","1");(' +
      ssulRuntime.toString() + ')(r,' + JSON.stringify(runOpts) + ');})();<\/script>';
    var dataTag = options.embedData === false ? '' :
      '<script type="application/json" class="ssul-backup-data">' + JSON.stringify(data).replace(/</g, '\\u003c') + '<\/script>';
    var block = '<div ' + rootAttrs + '>' + body + '</div>';

    if (mode === 'snippet') {
      return '<!-- 썰 아카이브 시작 -->\n<style>\n' + css + '\n</style>\n' + block + '\n' + script + '\n' + dataTag + '\n<!-- 썰 아카이브 끝 -->';
    }
    var title = data.site.title || '썰 아카이브';
    return '<!DOCTYPE html>\n<html lang="ko">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + esc(title) + '</title>\n<style>\n' + css + '\nhtml,body{margin:0;padding:0;background:' + color(data.theme.bg, '#ececec') + '}\n</style>\n</head>\n<body>\n' +
      block + '\n' + script + '\n' + dataTag + '\n</body>\n</html>';
  }

  /* ---------- O-note 미리보기 틀 안에 바로 그리기 ----------
   * host 안을 통째로 바꾸고, 실행 스크립트를 직접 붙임 (CSP 때문에 인라인 <script>를 쓰지 않음)
   * options: rid, start('', 'list', 'search', 'post:<id>'), pad(바깥 여백), edit('편집' 버튼 글자), fit(높이를 내용에 맞춤)
   */
  function mount(host, input, options) {
    options = options || {};
    // 틀(frame.js)은 postMessage로 받은 사본을 넘기므로 다시 복사하지 않음
    var data = normalize(options.owned ? (input || {}) : JSON.parse(JSON.stringify(input || {})));
    var rid = 'ssul-' + (options.rid || data.site.rid || uid());
    var S = '#' + rid;
    var css = buildCSS(data.theme, S, 'full', options.pad);
    if (options.fit) css += '\n' + S + '{min-height:0!important}';
    css += '\nhtml,body{margin:0;padding:0;background:' + color(data.theme.bg, '#ececec') + '}';
    host.innerHTML = '<style>\n' + css + '\n</style><div id="' + rid + '" class="ss-root" data-sort="' + esc(data.site.defaultSort || 'new') + '" data-per="' + Math.max(0, parseInt(data.site.perPage, 10) || 0) + '">' +
      bodyHTML(data, rid, { edit: options.edit || '', noBody: true }) + '</div>';
    var root = host.querySelector('.ss-root');
    // 본문은 화면에 숨겨진 채 전부 깔지 않고, 썰을 열 때 넣음 (썰이 많을 때 처음 그리는 시간을 줄임)
    var texts = {}, bodies = {};
    data.posts.forEach(function (p) {
      bodies[p.id] = p.html != null ? String(p.html) : rich(p.content);
      texts[p.id] = p.text != null ? p.text : plain(p.content);
    });
    ssulRuntime(root, { start: options.start || '', texts: texts, bodies: bodies });
    return root;
  }

  /* 내보낸 HTML에서 백업 데이터 꺼내기 */
  function extractData(html) {
    var m = String(html).match(/<script type="application\/json" class="ssul-backup-data">([\s\S]*?)<\/script>/);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch (e) { return null; }
  }

  global.SsulRender = {
    FONTS: FONTS, DEFAULT_THEME: DEFAULT_THEME, PRESETS: PRESETS,
    renderSite: renderSite, mount: mount, normalize: normalize, extractData: extractData,
    rich: rich, plain: plain, uid: uid, esc: esc
  };
})(typeof window !== 'undefined' ? window : this);
