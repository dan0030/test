// 공동작업실 ↔ 페어 폴더 기능 · 개인 작업실 글 불러오기
// - 작업실마다 페어 폴더 자료 하나 (멤버 · 페어틀 · 사진 · 커미션). 참여자 모두 함께 고침
//   → 개인 페어 폴더 화면(folders.js · folder-extras.js)을 그대로 쓰되, 저장만 작업실 서버로 보냄
// - 개인 작업실 글 불러오기: 원본은 그대로 두고, 고른 글의 '복사본'만 작업실 글로 만듦
//   (다른 참여자에게는 불러온 그 글만 보이고, 개인 작업실의 다른 기록은 보이지 않음)
import { store, all } from '../store.js';
import { icon, esc, modal, toast, TYPES, isRef, htmlToText, debounce } from '../ui.js';
import { cleanInlineHtml, richOrText } from '../form.js';
import { saveRoomImage, copyToRoom, removeRoomImages } from '../images.js';
import { renderPairtle } from './folders.js';
import { renderPhotos, renderWishes } from './folder-extras.js';

const sb = () => store.sb;
async function rpc(fn, args) {
  const { data, error } = await sb().rpc(fn, args);
  if (error) throw error;
  return data;
}
const FOLDER_KEYS = ['members', 'pairtle', 'faces', 'intros', 'pairImage', 'photos', 'wishes'];
const roomRefs = (v) => new Set(JSON.stringify(v || {}).match(/rimg:[\w-]+\/[\w.-]+/g) || []);
const folderErr = (e) => {
  const m = e?.message || '';
  if (m.includes('room_folder_too_big')) return '작업실 자료가 너무 커요. 사진은 올리기로 넣고, 오래된 항목을 정리해 주세요.';
  if (m.includes('room_not_member')) return '이 작업실에 참여하고 있지 않아요.';
  return '작업실 자료를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
};

// ---------------- 작업실 페어 폴더 (개인 폴더와 같은 모양의 객체) ----------------
export async function loadRoomFolder(room) {
  const r = await rpc('room_folder_get', { p_room: room.id });
  const data = { ...(r?.data || {}) };
  const f = {
    id: room.id,
    type: 'folder',
    data: { ...data, title: room.name, desc: room.descr, color: room.color || '#c9a7f0' },
    updatedBy: r?.updated_by || '',
    updatedAt: r?.updated_at || null,
  };
  const pending = new Map(); // key → 보낼 값
  let sent = roomRefs(data); // 서버에 있는 작업실 사진 참조
  const send = async () => {
    if (!pending.size) return;
    const batch = [...pending.entries()];
    pending.clear();
    for (const [key, value] of batch) {
      try { await rpc('room_folder_set', { p_room: room.id, p_key: key, p_value: value ?? null }); } catch (e) { toast(folderErr(e), 'error'); return; }
    }
    // 어디에서도 쓰지 않게 된 작업실 사진은 저장소에서 지움
    const now = roomRefs(FOLDER_KEYS.map((k) => f.data[k]));
    const gone = [...sent].filter((x) => !now.has(x));
    sent = now;
    if (gone.length) removeRoomImages(gone).catch(() => { /* 다음에 다시 */ });
  };
  const later = debounce(send, 900);
  f.room = {
    update(patch, { silent = false } = {}) {
      const before = Object.fromEntries(FOLDER_KEYS.map((k) => [k, JSON.stringify(f.data[k] ?? null)]));
      const base = JSON.parse(JSON.stringify(f.data));
      const next = typeof patch === 'function' ? patch(base) || base : { ...f.data, ...patch };
      f.data = { ...f.data, ...Object.fromEntries(FOLDER_KEYS.filter((k) => k in next).map((k) => [k, next[k]])) };
      FOLDER_KEYS.forEach((k) => { if (JSON.stringify(f.data[k] ?? null) !== before[k]) pending.set(k, f.data[k] ?? null); });
      if (!pending.size) return;
      if (silent) return later();
      return send();
    },
    saveImage: (file, kind) => saveRoomImage(room.id, file, kind),
    flush: send,
    async editMembers() {
      const cur = Array.isArray(f.data.members) ? f.data.members : [];
      const v = await modal({
        title: '페어틀 멤버 정하기',
        body: `<div class="form"><label class="lbl" for="rm-mem">캐릭터 이름 (한 줄에 한 명, 최대 8명)</label>
          <textarea class="input" id="rm-mem" rows="5" placeholder="예:\n하루\n유키">${esc(cur.join('\n'))}</textarea>
          <p class="muted small">2명이면 가운데에 질문이 오는 페어틀, 3명 이상이면 나란히 답하는 표가 돼요. 참여자 모두에게 같이 바뀌어요.</p></div>`,
        actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
          label: '저장', cls: 'primary', icon: 'check',
          value: (w) => [...new Set(w.querySelector('#rm-mem').value.split('\n').map((x) => x.trim().slice(0, 30)).filter(Boolean))].slice(0, 8),
        }],
      });
      if (!v || JSON.stringify(v) === JSON.stringify(cur)) return false;
      f.room.update({ members: v });
      return true;
    },
  };
  return f;
}

// 탭 그리기 (페어틀 · 사진 · 커미션)
export async function renderRoomFolderTab(body, room, tab, ctx) {
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  let f;
  try { f = await loadRoomFolder(room); } catch (e) { body.innerHTML = `<p class="muted">작업실 자료를 불러오지 못했어요. ${esc(folderErr(e))}</p>`; return; }
  if (!ctx.alive) return;
  ctx.flushers.push(() => f.room.flush());
  const who = f.updatedBy ? `<p class="muted small rf-who">${icon('users', 13)} 참여자 모두가 함께 고치는 자료예요 · 마지막 수정 ${esc(f.updatedBy)}</p>` : '';
  const draw = () => {
    if (!ctx.alive) return;
    body.innerHTML = '<div class="rf-body"></div>';
    const inner = body.querySelector('.rf-body');
    if (tab === 'pair') renderPairtle(inner, f, draw);
    if (tab === 'photos') renderPhotos(inner, f, draw);
    if (tab === 'wish') renderWishes(inner, f, draw);
    if (who) inner.insertAdjacentHTML('beforeend', who);
  };
  draw();
}

// ---------------- 개인 작업실 글 → 작업실 글 (꾸민 글 형식) ----------------
const IMPORT_TYPES = ['character', 'world', 'story', 'plot', 'ssul', 'memo'];
const head = (t, size = 1.25) => (t ? `<b style="font-size:${size}em">${esc(t)}</b><br>` : '');
const gap = '<br>';
const rich = (html) => { const c = cleanInlineHtml(html || ''); return c ? `${c}<br>` : ''; };

function wikiToRich(it) {
  const d = it.data;
  const R = window.NWR;
  if (!d.nw || !R) return richOrText(d.body, d.text || d.subtitle || '');
  const m = d.nw;
  const out = [];
  const pfOn = m.type === 'profile' && m.profile && m.profile.enabled !== false;
  if (pfOn) {
    if (m.profile.subtitle) out.push(`<i>${esc(R.plainText(m.profile.subtitle))}</i><br>`);
    (m.profile.groups || []).forEach((g) => {
      out.push(head(R.plainText(g.title || ''), 1.1));
      (g.rows || []).forEach((r) => {
        const label = R.plainText(r.label || '').trim();
        const val = cleanInlineHtml(r.value || '');
        if (label || val) out.push(`${label ? `<b>${esc(label)}</b> : ` : ''}${val}<br>`);
      });
      out.push(gap);
    });
  }
  if (typeof m.free === 'string') out.push(rich(m.free));
  const walk = (nodes, depth, prefix) => (nodes || []).forEach((c, i) => {
    const num = `${prefix}${i + 1}.`;
    out.push(gap, head(`${num} ${R.plainText(c.title || '')}`, depth ? 1.1 : 1.25));
    out.push(rich(c.body));
    walk(c.children, depth + 1, num);
  });
  walk(m.chapters, 0, '');
  (m.notices || []).forEach((n) => { const t = R.plainText(n.text || '').trim(); if (t) out.push(gap, `<i>※ ${esc(t)}</i><br>`); });
  return out.join('');
}
function storyToRich(d) {
  const out = [];
  if (d.summary) out.push(`<i>${esc(d.summary).replace(/\n/g, '<br>')}</i><br>`, gap);
  (d.chapters || []).forEach((c, i) => {
    if (!htmlToText(c.html || '').trim() && !c.title) return;
    if (i) out.push(gap);
    out.push(head(c.title || `${i + 1}화`), rich(c.html));
  });
  return out.join('');
}
function plotToRich(d) {
  const out = [];
  if (d.desc) out.push(`${esc(d.desc).replace(/\n/g, '<br>')}<br>`, gap);
  (d.events || []).forEach((e) => {
    const when = [e.when, e.at].filter(Boolean).join(' ');
    out.push(`<b>${e.done ? '✓ ' : '• '}${when ? `[${esc(when)}] ` : ''}${esc(e.title || '사건')}</b><br>`);
    if (e.desc) out.push(`${esc(e.desc).replace(/\n/g, '<br>')}<br>`);
    const meta = [e.place && `장소: ${e.place}`, (e.chars || []).length && `인물: ${e.chars.join(', ')}`].filter(Boolean).join(' · ');
    if (meta) out.push(`<small style="font-size:.8em">${esc(meta)}</small><br>`);
    out.push(gap);
  });
  return out.join('');
}
function ssulToRich(d) {
  const out = [];
  const meta = [d.date, ...(d.tags || []).map((t) => `#${t}`)].filter(Boolean).join(' ');
  if (meta) out.push(`<i>${esc(meta)}</i><br>`, gap);
  (d.toggles || []).forEach((t, i) => {
    if (i) out.push(gap);
    out.push(head(t.title || '(소제목 없음)', 1.1), `${richOrText(t.html, t.body)}<br>`);
  });
  return out.join('');
}
export function itemToRoomPost(it) {
  const d = it.data;
  let html = '';
  if (it.type === 'character' || it.type === 'world') html = wikiToRich(it);
  else if (it.type === 'story') html = storyToRich(d);
  else if (it.type === 'plot') html = plotToRich(d);
  else if (it.type === 'ssul') html = ssulToRich(d);
  else if (it.type === 'memo') html = esc(d.text || '').replace(/\n/g, '<br>');
  html = cleanInlineHtml(html);
  let title = d.title || '';
  if (!title && (it.type === 'character' || it.type === 'world') && d.nw && window.NWR) title = window.NWR.plainText(d.nw.title || '');
  if (!title && it.type === 'memo') title = (d.text || '').split('\n')[0].slice(0, 40);
  return { kind: it.type, title: (title || '제목 없음').slice(0, 200), html };
}

// 문서에 들어 있는 사진 (내 사진 저장소 참조 · https 주소)
function itemPhotos(it) {
  const json = JSON.stringify(it.data);
  const found = [
    ...['image', 'cover'].map((k) => it.data[k]).filter((v) => typeof v === 'string' && (isRef(v) || /^https:/.test(v))),
    ...(json.match(/oimg:[\w-]+\/[\w.-]+/g) || []),
    ...[...json.matchAll(/<img[^>]*?\ssrc=\\"(https:\/\/[^"\\]+)\\"/g)].map((m) => m[1]),
  ];
  return [...new Set(found)].slice(0, 30);
}

const textLen = (html) => { const el = document.createElement('div'); el.innerHTML = html; return (el.textContent || '').replace(/\s/g, '').length; };

// 불러오기 창 → 고른 글들을 작업실 글로 복사. 만든 글 수를 돌려줌
export async function importDialog(room) {
  if (store.locked) { toast('보안 금고가 잠겨 있어요. 먼저 잠금을 풀어 주세요.', 'error'); return 0; }
  const items = IMPORT_TYPES.flatMap((t) => all(t)).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
  if (!items.length) { toast('개인 작업실에 불러올 글이 없어요', 'error'); return 0; }
  const picked = new Set();
  let typeF = 'all';
  let q = '';
  const v = await modal({
    title: '개인 작업실 글 불러오기',
    wide: true,
    body: `<div class="form">
      <p class="muted small">${icon('copy', 13)} 고른 글의 <b>복사본</b>을 이 작업실에 만들어요. 개인 작업실의 원본은 그대로 있고, 작업실에서 고쳐도 원본은 바뀌지 않아요. 다른 참여자에게는 불러온 글만 보여요.</p>
      <div class="toolbar-row"><input class="input" id="ri-q" placeholder="제목으로 찾기" style="flex:1;min-width:140px">
        <div class="seg" id="ri-type"><button type="button" data-t="all" class="on">전체</button>${IMPORT_TYPES.filter((t) => items.some((i) => i.type === t)).map((t) => `<button type="button" data-t="${t}">${esc(TYPES[t].label)}</button>`).join('')}</div></div>
      <div class="ri-list" id="ri-list"></div>
      <span class="lbl">작업실에서 누가 볼 수 있나요?</span>
      <label class="radio-card"><input type="radio" name="ri-vis" value="public" checked><span>${icon('globe', 16)} <b>공개</b><small>작업실 참여자 모두 볼 수 있어요</small></span></label>
      <label class="radio-card"><input type="radio" name="ri-vis" value="private"><span>${icon('eye-off', 16)} <b>비공개</b><small>나만 봐요. 나중에 공개·비밀번호로 바꿀 수 있어요</small></span></label>
      <label class="check"><input type="checkbox" id="ri-photo" checked><span>글에 들어 있는 사진은 작업실 <b>사진</b> 탭에 함께 복사하기</span></label>
      <p class="muted small">작업실 글은 글자 꾸밈만 담을 수 있어서 사진·표·접기 같은 모양은 빠지고 글 내용이 옮겨져요.</p>
    </div>`,
    actions: [{ label: '취소', cls: 'ghost', value: () => null }, {
      label: '불러오기', cls: 'primary', icon: 'download',
      value: (w) => {
        if (!picked.size) { toast('불러올 글을 골라 주세요', 'error'); return false; }
        return { vis: w.querySelector('[name="ri-vis"]:checked').value, photos: w.querySelector('#ri-photo').checked };
      },
    }],
    onOpen: (w) => {
      const list = w.querySelector('#ri-list');
      const draw = () => {
        const shown = items.filter((i) => (typeFilter(i)) && (!q || (titleOf(i)).toLowerCase().includes(q)));
        list.innerHTML = shown.length ? shown.slice(0, 200).map((i) => `<label class="ri-row"><input type="checkbox" value="${esc(i.id)}" ${picked.has(i.id) ? 'checked' : ''}>
            <span class="type-tag">${icon(TYPES[i.type].icon, 13)} ${esc(TYPES[i.type].label)}</span><b>${esc(titleOf(i))}</b></label>`).join('')
          : '<p class="muted pad">해당하는 글이 없어요.</p>';
      };
      const typeFilter = (i) => typeF === 'all' || i.type === typeF;
      const titleOf = (i) => i.data.title || (i.type === 'memo' ? (i.data.text || '').split('\n')[0].slice(0, 40) : '') || '제목 없음';
      list.addEventListener('change', (e) => { const c = e.target.closest('input[type=checkbox]'); if (!c) return; if (c.checked) picked.add(c.value); else picked.delete(c.value); });
      w.querySelector('#ri-q').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
      w.querySelector('#ri-type').addEventListener('click', (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        typeF = b.dataset.t;
        w.querySelectorAll('#ri-type button').forEach((x) => x.classList.toggle('on', x === b));
        draw();
      });
      draw();
    },
  });
  if (!v) return 0;
  let made = 0;
  const newPhotos = [];
  const chosen = items.filter((i) => picked.has(i.id));
  toast(chosen.length > 1 ? `글 ${chosen.length}개를 불러오는 중…` : '불러오는 중…');
  for (const it of chosen) {
    try {
      const p = itemToRoomPost(it);
      await rpc('room_post_import', { p_room: room.id, p_kind: p.kind, p_title: p.title, p_html: p.html, p_chars: textLen(p.html), p_visibility: v.vis });
      made++;
    } catch (e) {
      const m = e?.message || '';
      toast(m.includes('too_big') ? `'${it.data.title || '제목 없음'}' 글이 너무 길어서 불러오지 못했어요` : m.includes('room_space') || m.includes('room_post_limit') ? '작업실 글 공간이 가득 찼어요' : '글을 불러오지 못했어요', 'error');
      if (!m.includes('too_big')) break;
      continue;
    }
    if (v.photos) {
      for (const src of itemPhotos(it)) {
        if (newPhotos.length >= 40) break;
        try { newPhotos.push({ id: crypto.randomUUID(), src: isRef(src) ? await copyToRoom(room.id, src) : src, cap: it.data.title || '', at: new Date().toISOString() }); } catch { /* 못 옮긴 사진은 건너뜀 */ }
      }
    }
  }
  if (newPhotos.length) {
    try {
      const f = await loadRoomFolder(room);
      await f.room.update((dd) => ({ ...dd, photos: [...newPhotos, ...(dd.photos || [])] }));
    } catch { toast('사진을 작업실에 옮기지 못했어요', 'error'); }
  }
  if (made) toast(`글 ${made}개를 불러왔어요${newPhotos.length ? ` (사진 ${newPhotos.length}장은 사진 탭에)` : ''}`, 'ok');
  return made;
}
