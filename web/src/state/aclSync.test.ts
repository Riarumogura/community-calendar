import type { CommunityConfig } from '@community-calendar/shared';
import { vi } from 'vitest';
import * as sharing from '../google/sharing';
import { aclSyncState, resetAclSync, runAclSync } from './aclSync';

const cfg: CommunityConfig = {
  name: 't', ownerEmail: 'o@example.com', communityCalendarId: 'g', groupColor: '#e5484d',
  createdAt: '2026-01-01T00:00:00.000Z',
  members: [
    { email: 'o@example.com', name: 'o', color: '#4f7cff', calendarIds: ['o@example.com'], role: 'owner' },
    { email: 'a@example.com', name: 'a', color: '#2fb67c', calendarIds: ['a@example.com'], role: 'admin' },
    { email: 'm@example.com', name: 'm', color: '#f5a524', calendarIds: ['m@example.com'], role: 'member' },
  ],
} as CommunityConfig;
const api = {} as never;

describe('runAclSync', () => {
  beforeEach(() => resetAclSync());
  afterEach(() => vi.restoreAllMocks());

  test('オーナーは syncCommunityAcl を呼び、ok', async () => {
    const spy = vi.spyOn(sharing, 'syncCommunityAcl').mockResolvedValue({ changed: 1, failed: [] });
    await runAclSync(cfg, 'O@example.com', api);
    expect(spy).toHaveBeenCalledWith(api, cfg, 'O@example.com', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(aclSyncState()).toEqual({ status: 'ok', failed: [] });
  });

  test('失敗があれば failed、例外でも throw せず failed', async () => {
    const spy = vi.spyOn(sharing, 'syncCommunityAcl').mockResolvedValueOnce({ changed: 0, failed: ['x@example.com'] });
    await runAclSync(cfg, 'o@example.com', api);
    expect(aclSyncState()).toEqual({ status: 'failed', failed: ['x@example.com'] });
    spy.mockRejectedValueOnce(new Error('boom'));
    await runAclSync(cfg, 'o@example.com', api);
    expect(aclSyncState()).toEqual({ status: 'failed', failed: [] });
  });

  test('管理者（ADMIN_MANAGES_ACL=false）は呼ばずに pending', async () => {
    const spy = vi.spyOn(sharing, 'syncCommunityAcl');
    await runAclSync(cfg, 'a@example.com', api);
    expect(spy).not.toHaveBeenCalled();
    expect(aclSyncState().status).toBe('pending');
  });

  test('メンバーは何もしない', async () => {
    const spy = vi.spyOn(sharing, 'syncCommunityAcl');
    await runAclSync(cfg, 'm@example.com', api);
    expect(spy).not.toHaveBeenCalled();
    expect(aclSyncState().status).toBe('idle');
  });

  test('実行中の再呼び出しは直列化され、終了後に最新の引数でもう1回', async () => {
    let release!: () => void;
    const spy = vi.spyOn(sharing, 'syncCommunityAcl').mockImplementationOnce(
      () => new Promise((r) => { release = () => r({ changed: 0, failed: [] }); }),
    ).mockResolvedValue({ changed: 0, failed: [] });
    const p1 = runAclSync(cfg, 'o@example.com', api);
    const cfg2 = { ...cfg, name: 'new' };
    const p2 = runAclSync(cfg2, 'o@example.com', api);
    expect(spy).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([p1, p2]);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][1]).toBe(cfg2);
  });

  test('実行中に reset しても、終了後（成功でも失敗でも）idle のまま', async () => {
    let release!: () => void;
    vi.spyOn(sharing, 'syncCommunityAcl').mockImplementationOnce(
      () => new Promise((r) => { release = () => r({ changed: 0, failed: ['old@example.com'] }); }),
    );
    const p = runAclSync(cfg, 'o@example.com', api);
    resetAclSync();
    release();
    await p;
    expect(aclSyncState()).toEqual({ status: 'idle', failed: [] });

    let fail!: () => void;
    vi.spyOn(sharing, 'syncCommunityAcl').mockImplementationOnce(
      () => new Promise((_, rej) => { fail = () => rej(new Error('x')); }),
    );
    const p2 = runAclSync(cfg, 'o@example.com', api);
    await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
    resetAclSync();
    fail();
    await p2;
    expect(aclSyncState()).toEqual({ status: 'idle', failed: [] });
  });

  test('reset 後の新しい run は古い run に飲まれず、古い結果は state に出ない', async () => {
    let releaseOld!: () => void;
    vi.spyOn(sharing, 'syncCommunityAcl')
      .mockImplementationOnce(() => new Promise((r) => { releaseOld = () => r({ changed: 0, failed: ['old@example.com'] }); }))
      .mockResolvedValueOnce({ changed: 1, failed: [] });
    const pOld = runAclSync(cfg, 'o@example.com', api);
    resetAclSync();
    const pNew = runAclSync(cfg, 'o@example.com', api); // 古い run が終わるまで始まらない
    releaseOld();
    await pOld;
    await pNew;
    expect(aclSyncState()).toEqual({ status: 'ok', failed: [] });
  });

  test('reset 後は ACL 変更を呼ばず、新しい run は古い run が終わってから始まる', async () => {
    const log: string[] = [];
    const gates: (() => void)[] = [];
    const gate = () => new Promise<void>((r) => gates.push(r));
    const slow = {
      listAcl: vi.fn(async () => { log.push('old list'); return []; }),
      insertAcl: vi.fn(async (_c: string, e: string) => { log.push(`old insert ${e}`); await gate(); }),
      patchAcl: vi.fn(async () => {}),
      deleteAcl: vi.fn(async () => {}),
    };
    const fresh = {
      listAcl: vi.fn(async () => { log.push('new list'); return []; }),
      insertAcl: vi.fn(async () => { log.push('new insert'); }),
      patchAcl: vi.fn(async () => {}),
      deleteAcl: vi.fn(async () => {}),
    };
    const p1 = runAclSync(cfg, 'o@example.com', slow as never);
    await vi.waitFor(() => expect(log).toContain('old insert a@example.com'));
    resetAclSync();
    const p2 = runAclSync(cfg, 'o@example.com', fresh as never);
    await Promise.resolve();
    expect(fresh.listAcl).not.toHaveBeenCalled();
    gates.shift()!(); // 古い run の最初の insert を完了
    await p1;
    await p2;
    expect(slow.insertAcl).toHaveBeenCalledTimes(1); // reset 後の変更なし
    expect(log.indexOf('new list')).toBeGreaterThan(log.lastIndexOf('old insert a@example.com'));
    expect(aclSyncState().status).toBe('ok');
  });
});
