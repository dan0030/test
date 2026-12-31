// 공동작업실 서버 함수 호출 + 짧은 캐시
// 탭을 옮길 때마다 서버를 기다리지 않도록, 읽기 결과를 잠깐(30초) 기억해 두고
// 작업실을 열면 다른 탭 자료도 미리 받아 둠. 무엇이든 고치면(쓰기 함수) 캐시를 비움
import { store } from '../store.js';

const TTL = 30 * 1000;
// 결과를 기억해도 되는 읽기 함수 (채팅·비밀번호 글처럼 매번 새로 받아야 하는 것은 제외)
const READS = new Set(['room_get', 'room_pfolders', 'room_pfolder_get', 'room_posts', 'room_wishes', 'room_photos_get', 'room_deadlines', 'room_todos', 'room_ssul_posts', 'room_hearts']);
// 서버에서 아무것도 바꾸지 않는 함수 (캐시를 비우지 않음)
const PURE = new Set(['my_rooms', 'room_comments', 'room_chat_new', 'room_chat_reads', 'room_chat_mutes', 'room_chat_since', 'room_chat_before', 'room_dm_list', 'room_post_get', 'room_img_used', 'my_usage']);
// 다른 자료에는 영향이 없는 쓰기: 적어 둔 읽기 결과만 버림
const ONLY = { room_heart_set: 'room_hearts' };
const cache = new Map(); // key → { at, p }

const keyOf = (fn, args) => `${fn}:${JSON.stringify(args || {})}`;
const copy = (v) => (v == null || typeof v !== 'object' ? v : structuredClone(v));

async function call(fn, args) {
  const { data, error } = await store.sb.rpc(fn, args);
  if (error) throw error;
  return data;
}

/** 서버 함수 호출. 읽기 함수는 30초 안에 같은 요청이면 기억해 둔 결과를 바로 돌려줌 (fresh: true면 새로 받음) */
export async function rpc(fn, args, { fresh = false } = {}) {
  if (!READS.has(fn)) {
    const r = await call(fn, args);
    if (ONLY[fn]) [...cache.keys()].forEach((k) => { if (k.startsWith(`${ONLY[fn]}:`)) cache.delete(k); });
    else if (!PURE.has(fn)) cache.clear(); // 무언가 바뀌었으니 기억한 자료는 버림
    return r;
  }
  const key = keyOf(fn, args);
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return copy(await hit.p);
  const entry = { at: Date.now(), p: call(fn, args) };
  cache.set(key, entry);
  entry.p.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  return copy(await entry.p);
}

/** 작업실 탭 자료를 미리 받아 둠 (이미 받아 둔 것은 건너뜀) */
export function prefetchRoom(roomId, day) {
  const jobs = [
    ['room_pfolders', { p_room: roomId }],
    ['room_wishes', { p_room: roomId }],
    ['room_photos_get', { p_room: roomId }],
    ['room_hearts', { p_room: roomId }],
    ['room_deadlines', { p_room: roomId }],
    ['room_todos', { p_room: roomId, p_day: day }],
  ];
  jobs.forEach(([fn, a]) => { rpc(fn, a).catch(() => { /* 탭을 열 때 다시 시도 */ }); });
}

/** 마지막으로 받은 작업실 정보 (탭을 옮길 때 머리말을 바로 그리기 위해, 이번 접속 동안만) */
const lastRoom = new Map();
export const rememberRoom = (room) => { if (room?.id) lastRoom.set(room.id, copy(room)); };
export const recalledRoom = (id) => copy(lastRoom.get(id) || null);
export const forgetRoom = (id) => { lastRoom.delete(id); cache.clear(); };
