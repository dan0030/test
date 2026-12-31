// 공동작업실 하트: 다른 참여자가 올린 글·사진에 한 사람이 하나씩 누름 (내가 올린 것은 받은 하트만 보임)
// 서버 설정(SQL) 전이거나 연결이 안 되면 하트를 아예 그리지 않음 (H.ready = false)
import { icon, esc, toast } from '../ui.js';
import { rpc } from './room-rpc.js';

const ERR = {
  room_heart_own: '내가 올린 것에는 하트를 누를 수 없어요',
  room_post_locked: '비밀번호를 넣고 글을 연 뒤에 하트를 누를 수 있어요',
  room_post_not_found: '글을 찾을 수 없어요. 다른 참여자가 지웠을 수 있어요',
  room_photo_not_found: '사진을 찾을 수 없어요. 다른 참여자가 지웠을 수 있어요',
  room_not_member: '이 작업실에 참여하고 있지 않아요',
};
const errText = (e) => { const m = e?.message || ''; const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'; };
const NONE = { n: 0, me: false, names: [] };

/** 작업실 하트 자료. 실패해도 오류를 내지 않음 */
export async function loadHearts(roomId) {
  let d = null;
  try { d = await rpc('room_hearts', { p_room: roomId }); } catch { /* 하트 없이 보여 줌 */ }
  const map = { post: d?.posts || {}, photo: d?.photos || {} };
  const busy = new Set();
  return {
    ready: !!d,
    get: (kind, id) => map[kind][id] || NONE,
    /** 누르기/취소. 화면은 바로 바꾸고(onChange), 저장하지 못하면 되돌림 */
    async toggle(kind, id, { pw = null, onChange } = {}) {
      const key = `${kind}:${id}`;
      if (busy.has(key)) return;
      busy.add(key);
      const old = this.get(kind, id);
      map[kind][id] = { ...old, n: Math.max(0, old.n + (old.me ? -1 : 1)), me: !old.me };
      onChange?.();
      try {
        map[kind][id] = await rpc('room_heart_set', { p_room: roomId, p_kind: kind, p_id: id, p_on: !old.me, p_pw: pw });
      } catch (e) { map[kind][id] = old; toast(errText(e), 'error'); }
      busy.delete(key);
      onChange?.();
    },
  };
}

/**
 * 하트 버튼. 누를 수 없는 것(내 글·내 사진, 잠긴 글)은 받은 하트 수만 보여 주고, 하나도 없으면 비워 둠
 * @param {{ mine?: boolean, locked?: boolean, always?: boolean }} o always: 하트가 없어도 자리를 보여 줌
 */
export function heartHTML(H, kind, id, { mine = false, locked = false, always = false } = {}) {
  if (!H?.ready || !id) return '';
  const h = H.get(kind, id);
  const who = h.names?.length ? `하트: ${h.names.join(', ')}` : '';
  const at = `data-hk="${kind}" data-hid="${esc(id)}"`;
  if (mine || locked) {
    return h.n || always ? `<span class="heart is-still ${h.n ? 'has' : ''}" ${at} title="${esc(who || (mine ? '아직 받은 하트가 없어요' : ''))}" aria-label="하트 ${h.n}개">${icon('heart', 15)}<b>${h.n}</b></span>` : '';
  }
  return `<button type="button" class="heart ${h.me ? 'on' : ''}" data-heart ${at} aria-pressed="${h.me}" aria-label="하트 ${h.n}개${h.me ? ', 누름' : ''}" title="${esc(who || '하트 누르기')}">${icon('heart', 15)}<b>${h.n || ''}</b></button>`;
}

/** host 안의 하트 버튼이 눌리게 함 (같은 host에는 한 번만 붙음). 목록 카드(링크) 안에서도 글이 열리지 않음 */
export function bindHearts(host, H, { pw = null, onChange } = {}) {
  const had = !!host.onoteHearts;
  host.onoteHearts = { H, pw, onChange };
  if (had) return;
  host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-heart]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const o = host.onoteHearts;
    const { hk, hid } = b.dataset;
    o.H.toggle(hk, hid, {
      pw: o.pw,
      onChange: () => {
        const focused = document.activeElement?.dataset?.hid === hid;
        host.querySelectorAll(`[data-heart][data-hk="${hk}"]`).forEach((x) => {
          if (x.dataset.hid !== hid) return;
          x.insertAdjacentHTML('afterend', heartHTML(o.H, hk, hid));
          const next = x.nextElementSibling;
          x.remove();
          if (focused) next.focus();
        });
        o.onChange?.(hk, hid);
      },
    });
  }, true);
}

/** 하트 누른 사람 닉네임 (글 화면·사진 크게 보기용) */
export function heartNames(H, kind, id) {
  const names = H?.ready ? H.get(kind, id).names || [] : [];
  return names.length > 6 ? `${names.slice(0, 6).join(', ')} 외 ${names.length - 6}명` : names.join(', ');
}

/** 하트 버튼 + 누른 사람 한 줄 */
export function heartLine(H, kind, id, o = {}) {
  if (!H?.ready || !id) return '';
  return `${heartHTML(H, kind, id, { ...o, always: true })}<span class="muted small" data-hnames>${esc(heartNames(H, kind, id))}</span>`;
}
const syncNames = (box, H) => (kind, id) => { const s = box.querySelector('[data-hnames]'); if (s) s.textContent = heartNames(H, kind, id); };
export const bindHeartLine = (box, H, { pw = null, onChange } = {}) => bindHearts(box, H, { pw, onChange: (k, id) => { syncNames(box, H)(k, id); onChange?.(k, id); } });

/** 글 화면에 하트 한 줄을 붙임 */
export async function mountPostHeart(box, { room, post, mine = false, pw = null }) {
  const H = await loadHearts(room);
  if (!box.isConnected || !H.ready) return;
  box.classList.add('heart-line');
  box.innerHTML = heartLine(H, 'post', post, { mine });
  bindHeartLine(box, H, { pw });
}
