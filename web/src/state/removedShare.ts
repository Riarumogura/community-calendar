import { createSignal } from 'solid-js';
import { normalizeConfig, type CommunityConfig } from '@community-calendar/shared';
import { listSharedToRemoved, type AclSyncApi } from '../google/sharing';

const KEY = 'cc.removedShare.answered';
const lc = (s: string) => s.toLowerCase();

/** まだ答えていない「外された人」のメール（小文字）。共有を外すか聞く対象 */
export const [pendingRemoved, setPendingRemoved] = createSignal<string[]>([]);
/** pendingRemoved を調べたときのログイン中アカウント（小文字）。別の人のカレンダーから外さないための照合用 */
export const [pendingOwner, setPendingOwner] = createSignal('');

/** 調べを始めるたび・リセットのたびに進める。古い調べの結果を捨てるため */
let generation = 0;

type Store = Record<string, string[]>;

function readStore(storage: Storage | undefined): Store {
  if (!storage) return {};
  try {
    const v: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Store) : {};
  } catch {
    return {}; // 壊れた保存は未回答として扱う
  }
}

function readAnswered(storage: Storage | undefined, me: string): string[] {
  const list = readStore(storage)[lc(me)];
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').map(lc) : [];
}

/** 答えを端末に残す（アカウントごと）。書き込めなくても続行 */
export function recordAnswer(storage: Storage | undefined, me: string, email: string): void {
  if (!storage) return;
  try {
    const store = readStore(storage);
    const key = lc(me);
    store[key] = [...new Set([...readAnswered(storage, me), lc(email)])];
    storage.setItem(KEY, JSON.stringify(store));
  } catch { /* 書き込み失敗は無視 */ }
}

/** 新しい設定のとき、外された人に自分のカレンダーを共有していて未回答の人を調べる。失敗しても何も出さない */
export async function loadRemovedShare(
  api: Pick<AclSyncApi, 'listAcl'>,
  config: CommunityConfig,
  me: string,
  storage: Storage | undefined,
): Promise<void> {
  const gen = ++generation;
  setPendingRemoved([]);
  setPendingOwner('');
  const norm = normalizeConfig(config);
  const current = new Set([...norm.members.map((m) => lc(m.email)), lc(norm.ownerEmail)]);
  const answered = new Set(readAnswered(storage, me));
  const candidates = norm.removedMembers.map((r) => r.email).filter((e) => !current.has(lc(e)) && !answered.has(lc(e)));
  const mine = norm.members.find((m) => lc(m.email) === lc(me))?.calendarIds ?? [];
  if (!candidates.length || !mine.length) return;
  try {
    const found = await listSharedToRemoved(api, mine, candidates);
    if (gen !== generation) return;
    setPendingOwner(lc(me));
    setPendingRemoved(found);
  } catch (e) {
    if (gen !== generation) return;
    console.warn('listSharedToRemoved failed', e);
  }
}

export function resetRemovedShare(): void {
  generation += 1;
  setPendingOwner('');
  setPendingRemoved([]);
}
