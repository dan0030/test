// 공동작업실 '커미션' 탭
// - 같이 넣을 커미션: 합작·단체로 신청할 커미션을 올리고, 참여자가 '나도 참여'로 손을 듦
// - 커미션 추천: 좋은 작가님·커미션 링크를 추천하고 좋아요. 마음에 들면 내 캐릭터 폴더 위시리스트에 담기
// 카드·추가 창은 개인 캐릭터 폴더의 커미션 화면(folder-extras.js)을 그대로 씀
import { store, all, update } from '../store.js';
import { icon, esc, emptyState, toast, confirmBox } from '../ui.js';
import { saveRoomImage, removeRoomImages, copyToMine } from '../images.js';
import { readMode, writeMode, modeSeg } from '../viewmode.js';
import { wishCard, wishDialog, pickFolder, bindBroken } from './folder-extras.js';
import { rpc } from './room-rpc.js';

const sb = () => store.sb;
const KIND = {
  together: { icon: 'users', label: '같이 넣기', add: '같이 넣을 커미션 올리기' },
  recommend: { icon: 'sparkles', label: '추천', add: '커미션 추천하기' },
};
const MODES = ['cards', 'list']; // 보기 방식 (개인 커미션 화면과 같은 모양)
const MODE_KEY = 'onote-rwish-mode';
const ORDER = ['want', 'asked', 'done'];
const errMsg = (e) => {
  const m = e?.message || '';
  if (m.includes('room_wish_limit')) return '작업실 커미션은 300개까지 올릴 수 있어요.';
  if (m.includes('room_wish_too_big')) return '내용이 너무 많아요. 작업물 사진 수를 줄여 주세요.';
  if (m.includes('room_no_edit')) return '올린 사람이나 작업실 주인만 고칠 수 있어요.';
  return '서버와 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
};
const refsOf = (v) => JSON.stringify(v || {}).match(/rimg:[\w-]+\/[\w.-]+/g) || [];

export async function renderRoomWishes(body, room, ctx, filter = 'all') {
  body.innerHTML = '<p class="muted">불러오는 중…</p>';
  let list;
  try { list = await rpc('room_wishes', { p_room: room.id }); } catch (e) { body.innerHTML = emptyState('cloud-off', '커미션을 불러오지 못했어요', errMsg(e)); return; }
  if (!ctx.alive) return;
  const again = (fl = filter) => renderRoomWishes(body, room, ctx, fl);
  const adapter = { room: { saveImage: (file, kind) => saveRoomImage(room.id, file, kind) } };
  const shown = filter === 'all' ? list : list.filter((w) => w.kind === filter);
  const cnt = (k) => list.filter((w) => w.kind === k).length;
  const seg = (k, label, n) => `<button type="button" data-f="${k}" class="${filter === k ? 'on' : ''}">${label} <span class="muted">${n}</span></button>`;
  const extra = (w) => {
    const head = `<div class="rw-head"><span class="chip ${w.kind === 'together' ? 'warn' : ''}">${icon(KIND[w.kind].icon, 12)} ${KIND[w.kind].label}</span><span class="muted small">${esc(w.by)}${w.mine ? ' (나)' : ''}</span></div>`;
    const foot = w.kind === 'together'
      ? `<div class="rw-foot"><span class="small">${icon('users', 13)} 참여 ${w.joiners.length}명${w.joiners.length ? ` · ${w.joiners.map(esc).join(', ')}` : ''}</span>
          <button type="button" class="btn ${w.joined ? 'ghost' : 'primary'} sm" data-mark="join">${w.joined ? '빠지기' : '나도 참여'}</button></div>`
      : `<div class="rw-foot"><button type="button" class="btn ghost sm ${w.liked ? 'on' : ''}" data-mark="like">♥ ${w.likes}</button>
          <button type="button" class="btn ghost sm" data-keep>${icon('gift', 14)} 내 위시에 담기</button></div>`;
    return { head, foot };
  };
  body.innerHTML = `
    <p class="hint">${icon('info', 14)} 작업실 참여자와 함께 보는 커미션 목록이에요. <b>같이 넣기</b>는 합작·단체로 신청할 커미션을 올리고 참여할 사람을 모아요. <b>추천</b>은 좋은 커미션을 소개하고 좋아요를 눌러요. 마음에 드는 추천은 내 캐릭터 폴더 위시리스트에 담을 수 있어요.</p>
    <div class="toolbar-row ph-tools">
      <button class="btn primary" data-add="together">${icon('users', 16)} ${KIND.together.add}</button>
      <button class="btn ghost" data-add="recommend">${icon('sparkles', 16)} ${KIND.recommend.add}</button>
      ${list.length ? modeSeg(MODES, readMode(MODE_KEY, MODES)) : ''}
      ${list.length ? `<div class="seg ph-seg">${seg('all', '전체', list.length)}${seg('together', '같이 넣기', cnt('together'))}${seg('recommend', '추천', cnt('recommend'))}</div>` : ''}
    </div>
    ${shown.length ? `<div class="wish-grid as-${readMode(MODE_KEY, MODES)}">${shown.map((w) => {
    const { head, foot } = extra(w);
    const card = wishCard({ ...w.data, id: w.id }, head);
    const i = card.lastIndexOf('</article>');
    return `${card.slice(0, i)}${foot}</article>`;
  }).join('')}</div>`
    : emptyState('gift', list.length ? '이 종류의 커미션이 없어요' : '아직 올라온 커미션이 없어요', list.length ? '' : '같이 신청할 커미션을 올리거나, 좋아하는 작가님의 커미션을 추천해 보세요.')}`;
  bindBroken(body);
  body.querySelector('.wm-mode')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    writeMode(MODE_KEY, b.dataset.m);
    body.querySelectorAll('.wm-mode button').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
    const g = body.querySelector('.wish-grid');
    if (g) MODES.forEach((m) => g.classList.toggle(`as-${m}`, m === b.dataset.m));
  });
  // 고칠 수 없는 카드는 수정·지우기·상태 버튼을 숨김
  body.querySelectorAll('.wish').forEach((el) => {
    const w = list.find((x) => x.id === el.dataset.id);
    if (w && !w.can_edit) el.querySelectorAll('[data-act]').forEach((b) => { if (b.dataset.act === 'status') b.disabled = true; else b.remove(); });
  });
  body.querySelector('.ph-seg')?.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) again(b.dataset.f); });
  body.querySelectorAll('[data-add]').forEach((b) => (b.onclick = async () => {
    const kind = b.dataset.add;
    const w = await wishDialog(null, adapter);
    if (!w) return;
    try { await rpc('room_wish_save', { p_room: room.id, p_id: null, p_kind: kind, p_data: w }); toast(kind === 'together' ? '같이 넣을 커미션을 올렸어요' : '커미션을 추천했어요', 'ok'); again(filter === 'all' || filter === kind ? filter : 'all'); } catch (e) { toast(errMsg(e), 'error'); }
  }));
  body.querySelector('.wish-grid')?.addEventListener('click', async (e) => {
    const card = e.target.closest('.wish'); if (!card) return;
    const w = list.find((x) => x.id === card.dataset.id); if (!w) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    const mark = e.target.closest('[data-mark]')?.dataset.mark;
    if (mark) {
      try { await rpc('room_wish_mark', { p_id: w.id, p_what: mark }); again(); } catch (er) { toast(errMsg(er), 'error'); }
      return;
    }
    if (e.target.closest('[data-keep]')) {
      const folders = all('folder');
      if (!folders.length) { toast('먼저 개인 작업실에 캐릭터 폴더를 만들어 주세요', 'error'); return; }
      const f = await pickFolder(folders, '어느 캐릭터 폴더 위시리스트에 담을까요?');
      if (!f) return;
      const { works, ...rest } = w.data; // 받은 작업물은 작업실 사진이라 담지 않음
      // 작업실에 올린 썸네일은 내 사진으로 복사 (작업실에서 나가거나 글이 지워져도 보이게). 못 옮기면 기본 썸네일
      if (/^rimg:/.test(rest.image || '')) { try { rest.image = await copyToMine(rest.image); } catch { rest.image = ''; } }
      update(f.id, (dd) => ({ ...dd, wishes: [{ ...rest, id: crypto.randomUUID(), status: 'want', appliedAt: '', dueAt: '', doneAt: '', works: [], at: new Date().toISOString() }, ...(dd.wishes || [])] }), { silent: true });
      toast(`'${f.data.title || '폴더'}' 위시리스트에 담았어요`, 'ok');
      return;
    }
    if (!act || !w.can_edit) return;
    if (act === 'status') {
      const next = ORDER[(ORDER.indexOf(w.data.status || 'want') + 1) % ORDER.length];
      try { await rpc('room_wish_save', { p_room: room.id, p_id: w.id, p_kind: w.kind, p_data: { ...w.data, status: next } }); again(); } catch (er) { toast(errMsg(er), 'error'); }
    }
    if (act === 'edit') {
      const nw = await wishDialog({ ...w.data, id: w.id }, adapter);
      if (!nw) return;
      const gone = refsOf(w.data).filter((r) => !refsOf(nw).includes(r));
      try { await rpc('room_wish_save', { p_room: room.id, p_id: w.id, p_kind: w.kind, p_data: nw }); if (gone.length) removeRoomImages(gone).catch(() => {}); again(); } catch (er) { toast(errMsg(er), 'error'); }
    }
    if (act === 'del') {
      if (!(await confirmBox(`'${w.data.title || '커미션'}'을(를) 지울까요? 참여자 모두에게서 사라져요.`, '지우기', true))) return;
      try { await rpc('room_wish_delete', { p_id: w.id }); removeRoomImages(refsOf(w.data)).catch(() => {}); again(); } catch (er) { toast(errMsg(er), 'error'); }
    }
  });
}
