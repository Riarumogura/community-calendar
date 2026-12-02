import { createSignal } from 'solid-js';
import { canSyncAcl, roleOf, type CommunityConfig } from '@community-calendar/shared';
import { syncCommunityAcl, type AclSyncApi } from '../google/sharing';
import { calendarApi } from './session';

export type AclSyncState = {
  status: 'idle' | 'running' | 'ok' | 'failed' | 'pending';
  failed: string[];
};

const IDLE: AclSyncState = { status: 'idle', failed: [] };
export const [aclSyncState, setAclSyncState] = createSignal<AclSyncState>(IDLE);

type Job = { config: CommunityConfig; selfEmail: string; api: AclSyncApi };
type Run = { promise: Promise<void>; ctrl: AbortController };
let current: Run | null = null; // reset されていない実行中の run
let stale: Promise<void> | null = null; // reset された未終了の run（次の run はこれを待つ）
let queued: Job | null = null;
let generation = 0;

export function resetAclSync(): void {
  generation += 1;
  queued = null;
  if (current) {
    const old = current;
    old.ctrl.abort(); // 古い run は次の確認で ACL の変更を止める
    const prev = stale;
    const settled: Promise<void> = Promise.all([prev, old.promise]).then(() => {
      if (stale === settled) stale = null;
    });
    stale = settled;
  }
  current = null;
  setAclSyncState(IDLE);
}

async function execute(job: Job, gen: number, signal: AbortSignal): Promise<void> {
  const put = (st: AclSyncState) => {
    if (gen === generation) setAclSyncState(st);
  };
  put({ status: 'running', failed: [] });
  try {
    const r = await syncCommunityAcl(job.api, job.config, job.selfEmail, { signal });
    put(r.failed.length === 0 ? { status: 'ok', failed: [] } : { status: 'failed', failed: r.failed });
  } catch (e) {
    console.warn('syncCommunityAcl failed', e);
    put({ status: 'failed', failed: [] });
  }
}

/** ログイン後の ACL 同期。オーナーだけが実行。管理者は pending を立てるだけ。例外は投げない */
export function runAclSync(config: CommunityConfig, selfEmail: string, api: AclSyncApi = calendarApi): Promise<void> {
  if (!canSyncAcl(config, selfEmail)) {
    if (roleOf(config, selfEmail) === 'admin') setAclSyncState({ status: 'pending', failed: [] });
    return Promise.resolve();
  }
  const job: Job = { config, selfEmail, api };
  if (current) {
    queued = job; // 最新の引数で、終了後にもう1回
    return current.promise;
  }
  const gen = generation;
  const ctrl = new AbortController();
  const prev = stale;
  let run!: Run;
  run = {
    ctrl,
    promise: (async () => {
      if (prev) await prev; // reset 前の古い run が止まるまで待つ（2つのループを重ねない）
      let next: Job | null = job;
      while (next && gen === generation) {
        queued = null;
        await execute(next, gen, ctrl.signal);
        next = gen === generation ? queued : null;
      }
      if (current === run) current = null;
    })(),
  };
  current = run;
  return run.promise;
}
