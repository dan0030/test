// 공동작업실 글 코멘트: 참여자 모두가 보고, 답글·답글의 답글을 계속 달 수 있음
// (2단계 이상 답글도 1단계 답글과 같은 폭으로, 누구에게 단 답글인지 '@이름'으로 표시)
// 글쓴이·작업실 주인은 그 글의 코멘트를 막을 수 있음 (이미 달린 코멘트는 그대로 보임)
import { icon, esc, toast, timeAgo, confirmBox, modal } from '../ui.js';
import { rpc } from './room-rpc.js';

const ERR = {
  room_comments_off: '이 글은 코멘트를 막아 두었어요',
  room_comment_not_found: '코멘트가 지워졌어요',
  room_comment_limit: '이 글에는 코멘트를 더 달 수 없어요',
  room_no_edit: '권한이 없어요',
  room_post_locked: '비밀번호가 걸린 글이에요',
  room_post_not_found: '글을 찾을 수 없어요',
  room_not_member: '이 작업실에 참여하고 있지 않아요',
  too_big: '코멘트가 너무 길어요 (2,000자까지)',
};
const errText = (e) => { const m = e?.message || ''; const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; };
const text = (s) => esc(s || '').replace(/\n/g, '<br>');

// to: 답글의 답글이면 누구에게 단 것인지 (이름)
function itemHTML(c, off, reply = false, to = '') {
  if (c.deleted) return `<div class="rc-item gone ${reply ? 'reply' : ''}" data-c="${esc(c.id)}"><span class="muted small">${icon('message-square-x', 13)} 지운 코멘트예요</span></div>`;
  return `<div class="rc-item ${reply ? 'reply' : ''}" data-c="${esc(c.id)}">
    <div class="rc-meta"><b>${esc(c.author)}</b>${c.mine ? '<span class="muted small">(나)</span>' : ''}${c.is_post_author ? `<span class="chip">${icon('pen-line', 11)} 글쓴이</span>` : ''}
      <span class="muted small" title="${esc(new Date(c.at).toLocaleString('ko-KR'))}">${timeAgo(c.at)}${c.edited ? ' · 수정됨' : ''}</span></div>
    <div class="rc-text">${to ? `<span class="rc-to">@${esc(to)}</span> ` : ''}${text(c.body)}</div>
    <div class="rc-act">
      ${!off ? `<button type="button" class="link" data-rc="reply">${icon('reply', 14)} 답글</button>` : ''}
      ${c.mine ? `<button type="button" class="link" data-rc="edit">${icon('pencil', 14)} 고치기</button>` : ''}
      ${c.can_del ? `<button type="button" class="link danger" data-rc="del">${icon('trash', 14)} 지우기</button>` : ''}
    </div>
  </div>`;
}
const newBox = (ph, parent = '') => `<div class="rc-new" ${parent ? `data-parent="${esc(parent)}"` : ''}>
  <textarea class="input" rows="2" maxlength="2000" placeholder="${esc(ph)}"></textarea>
  <button type="button" class="btn primary sm" data-rc="send" title="올리기">${icon('send', 15)}</button>
</div>`;

/**
 * box 안에 코멘트 칸을 그림
 * @param {HTMLElement} box
 * @param {{ post: string, pw?: string|null, onCount?: (n:number)=>void }} o
 */
export function mountRoomComments(box, { post, pw = null, onCount } = {}) {
  const st = { data: null, alive: true };
  const draw = () => {
    const d = st.data;
    if (!d) { box.innerHTML = `<section class="comments room-comments"><h4>${icon('messages-square', 16)} 코멘트</h4><p class="muted small">불러오는 중…</p></section>`; return; }
    const tops = d.items.filter((c) => !c.parent);
    const kids = (id) => d.items.filter((c) => c.parent === id);
    // 맨 위 코멘트 아래의 모든 답글을 단 순서대로 (깊이와 상관없이 같은 폭)
    const flat = (id) => kids(id).flatMap((r) => [r, ...flat(r.id)]);
    const byId = new Map(d.items.map((c) => [c.id, c]));
    const replyHTML = (r, topId) => {
      const par = r.parent !== topId ? byId.get(r.parent) : null;
      return itemHTML(r, d.off, true, par ? (par.deleted ? '지운 코멘트' : par.author) : '');
    };
    const n = d.items.filter((c) => !c.deleted).length;
    onCount?.(n);
    box.innerHTML = `<section class="comments room-comments">
      <div class="rc-head"><h4>${icon('messages-square', 16)} 코멘트 <span class="muted">${n}</span></h4><span class="grow"></span>
        ${d.can_lock ? `<button type="button" class="btn ghost sm" data-rc="lock" title="${d.off ? '다시 코멘트를 받아요' : '새 코멘트와 답글을 막아요. 이미 달린 코멘트는 남아요'}">${icon(d.off ? 'message-square' : 'message-square-off', 14)} 코멘트 ${d.off ? '열기' : '막기'}</button>` : ''}</div>
      <p class="muted small">작업실 참여자 모두에게 보여요.</p>
      ${tops.length ? `<div class="rc-list">${tops.map((c) => `<div class="rc-thread">${itemHTML(c, d.off)}${flat(c.id).map((r) => replyHTML(r, c.id)).join('')}</div>`).join('')}</div>` : ''}
      ${d.off ? `<p class="rc-off">${icon('message-square-off', 15)} 이 글은 코멘트를 막아 두었어요.</p>` : newBox('코멘트 남기기 (Ctrl+Enter로 올리기)')}
    </section>`;
  };
  const load = async () => {
    try {
      st.data = await rpc('room_comments', { p_post: post, p_pw: pw });
      if (st.alive) draw();
    } catch (e) {
      if (st.alive) box.innerHTML = `<section class="comments room-comments"><h4>${icon('messages-square', 16)} 코멘트</h4><p class="muted small">${esc(errText(e))}</p></section>`;
    }
  };
  const send = async (wrap) => {
    const ta = wrap.querySelector('textarea');
    const v = ta.value.trim(); if (!v) return;
    const btn = wrap.querySelector('[data-rc="send"]'); btn.disabled = true;
    try {
      await rpc('room_comment_add', { p_post: post, p_body: v, p_parent: wrap.dataset.parent || null, p_pw: pw });
      await load();
    } catch (e) { toast(errText(e), 'error'); btn.disabled = false; if (/room_comments_off/.test(e?.message || '')) load(); }
  };
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.matches('.rc-new textarea')) { e.preventDefault(); send(e.target.closest('.rc-new')); }
  });
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rc]'); if (!b) return;
    const kind = b.dataset.rc;
    const item = b.closest('[data-c]');
    const c = item && st.data?.items.find((x) => x.id === item.dataset.c);
    if (kind === 'send') return send(b.closest('.rc-new'));
    if (kind === 'reply' && c) {
      // 답글 칸은 한 번에 하나만: 다른 코멘트의 답글 칸은 (비어 있으면) 닫고, 누른 코멘트 바로 아래에 엶
      let w = item.nextElementSibling?.matches(`.rc-new[data-parent="${CSS.escape(c.id)}"]`) ? item.nextElementSibling : null;
      box.querySelectorAll('.rc-new.reply').forEach((x) => { if (x !== w && !x.querySelector('textarea').value.trim()) x.remove(); });
      if (!w) { item.insertAdjacentHTML('afterend', newBox(`${c.author}님에게 답글`, c.id)); w = item.nextElementSibling; w.classList.add('reply'); }
      w.querySelector('textarea').focus();
      return;
    }
    try {
      if (kind === 'edit' && c) {
        const v = await modal({
          title: '코멘트 고치기',
          body: `<textarea class="input" id="rce" rows="5" maxlength="2000">${esc(c.body)}</textarea>`,
          actions: [{ label: '취소', cls: 'ghost', value: () => null }, { label: '저장', cls: 'primary', icon: 'check', value: (w) => w.querySelector('#rce').value.trim() || false }],
        });
        if (!v || v === c.body) return;
        await rpc('room_comment_edit', { p_id: c.id, p_body: v });
      } else if (kind === 'del' && c) {
        if (!(await confirmBox(c.mine ? '이 코멘트를 지울까요?' : `${c.author}님의 코멘트를 지울까요?`, '지우기', true))) return;
        await rpc('room_comment_delete', { p_id: c.id });
      } else if (kind === 'lock') {
        const off = !st.data.off;
        await rpc('room_comments_lock', { p_post: post, p_off: off });
        toast(off ? '이 글의 코멘트를 막았어요' : '다시 코멘트를 받을 수 있어요', 'ok');
      } else return;
      await load();
    } catch (err) { toast(errText(err), 'error'); }
  });
  draw();
  load();
  return { reload: load, cleanup: () => { st.alive = false; } };
}

/** 넓게 펼쳐 읽는 화면(연성 읽기)용: 오른쪽 아래 코멘트 버튼 → 창으로 열기 */
export function roomCommentsButton(root, { post, pw = null }) {
  root.querySelector('.rc-fab')?.remove();
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn rc-fab'; b.innerHTML = `${icon('messages-square', 18)}<span>코멘트</span>`;
  b.addEventListener('click', () => {
    modal({ title: '코멘트', wide: true, body: '<div class="rc-modal"></div>', onOpen: (w) => mountRoomComments(w.querySelector('.rc-modal'), { post, pw }) });
  });
  root.appendChild(b);
}
