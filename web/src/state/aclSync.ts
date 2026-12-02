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
let running: Promise<void> | null = null;
let queued: Job | null = null;
let generation = 0;
let runToken: object | null = null;

export function resetAclSync(): void {
  generation += 1;
  queued = null;
  running = null;
  runToken = null;
  setAclSyncState(IDLE);
}

async function execute(job: Job, gen: number): Promise<void> {
  const put = (st: AclSyncState) => {
    if (gen === generation) setAclSyncState(st);
  };
  put({ status: 'running', failed: [] });
  try {
    const r = await syncCommunityAcl(job.api, job.config, job.selfEmail);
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
  if (running) {
    queued = job; // 最新の引数で、終了後にもう1回
    return running;
  }
  const gen = generation;
  const token = {};
  const p: Promise<void> = (async () => {
    let next: Job | null = job;
    while (next && gen === generation) {
      queued = null;
      await execute(next, gen);
      next = gen === generation ? queued : null;
    }
    if (runToken === token) {
      running = null;
      runToken = null;
    }
  })();
  running = p;
  runToken = token;
  return p;
}
