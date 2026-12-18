import { describe, expect, test, vi } from 'vitest';
import type { CommunityConfig } from '@community-calendar/shared';
import { ensureSharing, listSharedToRemoved, removeFromUpcomingEvents, revokeShare, shareCommunityCalendar, syncCommunityAcl, type SharingApi } from './sharing';

type Acl = { scope: { type: string; value?: string }; role: string };

function fakeApi(acls: Record<string, Acl[]>) {
  const calls: string[] = [];
  const api: SharingApi = {
    listAcl: vi.fn(async (calendarId: string) => {
      calls.push(`list ${calendarId}`);
      return acls[calendarId] ?? [];
    }),
    insertAcl: vi.fn(async (calendarId: string, email: string, role: 'reader' | 'writer') => {
      calls.push(`insert ${calendarId} ${email} ${role}`);
    }),
  };
  return { api, calls };
}

const user = (value: string, role = 'reader'): Acl => ({ scope: { type: 'user', value }, role });

test('ensureSharing: ACL にすでにいる相手には insertAcl しない', async () => {
  const { api, calls } = fakeApi({
    'cal-a': [user('me@example.com', 'owner'), user('B@Example.com', 'reader')],
    'cal-b': [user('c@example.com', 'writer'), { scope: { type: 'default' }, role: 'freeBusyReader' }],
  });

  const r = await ensureSharing(api, ['cal-a', 'cal-b'], ['b@example.com', 'c@example.com'], 'me@example.com');

  expect(r).toEqual({ added: 2 });
  expect(calls).toEqual([
    'list cal-a',
    'insert cal-a c@example.com reader',
    'list cal-b',
    'insert cal-b b@example.com reader',
  ]);
});

test('ensureSharing: 自分自身は相手に含まれていても、ACL に owner 行が無くても付けない', async () => {
  const { api, calls } = fakeApi({ 'me@example.com': [] });

  const r = await ensureSharing(api, ['me@example.com'], ['Me@Example.com', 'd@example.com'], 'me@example.com');

  expect(r).toEqual({ added: 1 });
  expect(calls).toEqual(['list me@example.com', 'insert me@example.com d@example.com reader']);
});

test('ensureSharing: カレンダーが無ければ何も呼ばない', async () => {
  const { api, calls } = fakeApi({});
  expect(await ensureSharing(api, [], ['b@example.com'], 'me@example.com')).toEqual({ added: 0 });
  expect(calls).toEqual([]);
});

test('shareCommunityCalendar: まだ無いメンバーにだけ writer を付ける', async () => {
  const { api, calls } = fakeApi({ 'group-1': [user('me@example.com', 'owner'), user('b@example.com', 'writer')] });

  await shareCommunityCalendar(api, 'group-1', ['b@example.com', 'c@example.com', 'd@example.com'], 'me@example.com');

  expect(calls).toEqual([
    'list group-1',
    'insert group-1 c@example.com writer',
    'insert group-1 d@example.com writer',
  ]);
});

test('shareCommunityCalendar: 自分自身は ACL に owner 行が無くても付けない', async () => {
  const { api, calls } = fakeApi({ 'group-1': [] });

  await shareCommunityCalendar(api, 'group-1', ['ME@example.com', 'b@example.com'], 'me@example.com');

  expect(calls).toEqual(['list group-1', 'insert group-1 b@example.com writer']);
});

describe('Task3 acl sync / membership', () => {
  const mkCfg = (): CommunityConfig => ({
    name: 'g', ownerEmail: 'own@x.com', communityCalendarId: 'comm', groupColor: '#e5484d', createdAt: '2026-01-01',
    members: [
      { email: 'own@x.com', name: 'o', color: '#1', calendarIds: [], role: 'admin' },
      { email: 'me@x.com', name: 'm', color: '#1', calendarIds: [], role: 'admin' },
      { email: 'Adm@x.com', name: 'a', color: '#1', calendarIds: [], role: 'admin' },
      { email: 'mem@x.com', name: 'b', color: '#1', calendarIds: [], role: 'member' },
      { email: 'view@x.com', name: 'c', color: '#1', calendarIds: [], role: 'viewer' },
      { email: 'new@x.com', name: 'd', color: '#1', calendarIds: [], role: 'viewer' },
    ],
    settings: { membersCanCreate: true, membersCanEditOthers: false },
    removedMembers: [{ email: 'gone@x.com', removedAt: '2026-11-01T00:00:00Z' } as never, { email: 'gone2@x.com', removedAt: '2026-11-01T00:00:00Z' } as never],
  });
  const aclApi = (acl: Acl[], failOn: string[] = []) => {
    const ops: string[] = [];
    const guard = (e: string) => { if (failOn.includes(e)) throw new Error('x'); };
    return {
      ops,
      api: {
        listAcl: vi.fn(async () => acl),
        insertAcl: vi.fn(async (_c: string, e: string, r: string) => { guard(e); ops.push(`insert ${e} ${r}`); }),
        patchAcl: vi.fn(async (_c: string, e: string, r: string) => { guard(e); ops.push(`patch ${e} ${r}`); }),
        deleteAcl: vi.fn(async (_c: string, e: string) => { guard(e); ops.push(`delete ${e}`); }),
      },
    };
  };

  test('syncCommunityAcl: 差分だけ変える', async () => {
    const { api, ops } = aclApi([
      user('adm@x.com', 'reader'), user('mem@x.com', 'writer'), user('view@x.com', 'writer'), user('gone@x.com', 'reader'),
    ]);
    const r = await syncCommunityAcl(api, mkCfg(), 'me@x.com');
    expect(ops).toEqual(['patch adm@x.com writer', 'patch view@x.com reader', 'insert new@x.com reader', 'delete gone@x.com']);
    expect(r).toEqual({ changed: 4, failed: [] });
  });

  test('syncCommunityAcl: signal が中止されたら、それ以降の insert/patch/delete を呼ばない', async () => {
    const { api, ops } = aclApi([
      user('adm@x.com', 'reader'), user('mem@x.com', 'writer'), user('view@x.com', 'writer'), user('gone@x.com', 'reader'),
    ]);
    const ctrl = new AbortController();
    const patch = api.patchAcl;
    api.patchAcl = vi.fn(async (...a: Parameters<typeof patch>) => {
      await patch(...a);
      ctrl.abort();
    });
    const r = await syncCommunityAcl(api, mkCfg(), 'me@x.com', { signal: ctrl.signal });
    expect(ops).toEqual(['patch adm@x.com writer']);
    expect(r.changed).toBe(1);
    // listAcl の後で中止済みなら何も書かない
    const { api: api2, ops: ops2 } = aclApi([user('adm@x.com', 'reader')]);
    const c2 = new AbortController();
    api2.listAcl = vi.fn(async () => { c2.abort(); return [user('adm@x.com', 'reader')]; });
    await syncCommunityAcl(api2, mkCfg(), 'me@x.com', { signal: c2.signal });
    expect(ops2).toEqual([]);
  });

  test('syncCommunityAcl / revokeShare: patch・delete は ACL 側のメール表記を使う', async () => {
    const cfg = mkCfg();
    cfg.removedMembers = [{ email: 'GONE@x.com', removedAt: '2026-11-01T00:00:00Z' } as never];
    const { api, ops } = aclApi([user('adm@x.com', 'reader'), user('Gone@X.com', 'reader')]);
    await syncCommunityAcl(api, cfg, 'me@x.com');
    expect(ops).toContain('patch adm@x.com writer');
    expect(ops).toContain('delete Gone@X.com');
    const rv = { listAcl: vi.fn(async () => [user('Gone@X.com', 'reader')]), deleteAcl: vi.fn(async () => {}) };
    await revokeShare(rv, ['a'], 'gone@x.com');
    expect(rv.deleteAcl).toHaveBeenCalledWith('a', 'Gone@X.com');
  });

  test('syncCommunityAcl: default/group・対象外メール・自分・オーナーには触らない', async () => {
    const { api, ops } = aclApi([
      { scope: { type: 'default' }, role: 'reader' },
      { scope: { type: 'group', value: 'gone@x.com' }, role: 'reader' },
      { scope: { type: 'domain', value: 'x.com' }, role: 'reader' },
      user('own@x.com', 'owner'), user('me@x.com', 'owner'), user('stranger@x.com', 'writer'),
      user('adm@x.com', 'writer'), user('mem@x.com', 'writer'), user('view@x.com', 'reader'), user('new@x.com', 'reader'),
    ]);
    const r = await syncCommunityAcl(api, mkCfg(), 'me@x.com');
    expect(ops).toEqual([]);
    expect(r).toEqual({ changed: 0, failed: [] });
  });

  test('syncCommunityAcl: members と removedMembers の両方にいるメールはメンバー優先で、deleteAcl しない', async () => {
    const cfg = mkCfg();
    cfg.removedMembers = [{ email: 'MEM@x.com', removedAt: '2026-11-01T00:00:00Z' } as never, { email: 'new@x.com', removedAt: '2026-11-01T00:00:00Z' } as never];
    const { api, ops } = aclApi([user('mem@x.com', 'reader')]);
    await syncCommunityAcl(api, cfg, 'me@x.com');
    expect(api.deleteAcl).not.toHaveBeenCalled();
    expect(ops).toContain('patch mem@x.com writer');
    expect(ops).toContain('insert new@x.com reader');
  });

  test('syncCommunityAcl: ownerEmail が removedMembers にいても、オーナーのメールには一切触らない', async () => {
    const cfg = mkCfg();
    cfg.members = cfg.members.filter((m) => m.email !== 'own@x.com');
    cfg.removedMembers = [{ email: 'OWN@x.com', removedAt: '2026-11-01T00:00:00Z' } as never];
    const { api, ops } = aclApi([user('own@x.com', 'writer')]);
    await syncCommunityAcl(api, cfg, 'adm@x.com');
    expect(ops.filter((o) => /own@x\.com/i.test(o))).toEqual([]);
    expect(api.deleteAcl).not.toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/own@x\.com/i));
  });

  test('syncCommunityAcl: 1件失敗しても続け failed に返す', async () => {
    const { api, ops } = aclApi([user('gone@x.com', 'reader')], ['Adm@x.com']);
    const r = await syncCommunityAcl(api, mkCfg(), 'me@x.com');
    expect(r.failed).toEqual(['Adm@x.com']);
    expect(r.changed).toBe(4);
    expect(ops).toContain('delete gone@x.com');
  });

  test('listSharedToRemoved / revokeShare: reader だけ', async () => {
    const acls: Record<string, Acl[]> = {
      a: [user('Gone@x.com', 'reader'), user('gone2@x.com', 'writer'), user('other@x.com', 'reader')],
      b: [user('gone2@x.com', 'owner'), user('gone@x.com', 'reader')],
    };
    const api = { listAcl: vi.fn(async (id: string) => acls[id]), deleteAcl: vi.fn(async () => {}) };
    expect(await listSharedToRemoved(api, ['a', 'b'], ['gone@x.com', 'gone2@x.com'])).toEqual(['gone@x.com']);
    await revokeShare(api, ['a', 'b'], 'gone2@x.com');
    expect(api.deleteAcl).not.toHaveBeenCalled();
    await revokeShare(api, ['a', 'b'], 'gone@x.com');
    expect(api.deleteAcl.mock.calls).toEqual([['a', 'Gone@x.com'], ['b', 'gone@x.com']]);
  });

  test('removeFromUpcomingEvents: 終わっていない・参加者の予定だけ。失敗は数える', async () => {
    const now = new Date('2026-12-02T00:00:00Z');
    const ev = (id: string, end: { dateTime?: string; date?: string }, emails: string[]) =>
      ({ id, iCalUID: id, etag: 'e', start: { dateTime: '2026-12-01T00:00:00Z' }, end, attendees: emails.map((email) => ({ email })) });
    const listEvents = vi.fn(async () => [
      ev('past', { dateTime: '2026-12-01T10:00:00Z' }, ['t@x.com', 'o@x.com']),
      ev('ok', { dateTime: '2026-12-03T10:00:00Z' }, ['b@x.com', 'T@x.com', 'c@x.com']),
      ev('none', { dateTime: '2026-12-03T10:00:00Z' }, ['b@x.com']),
      ev('allday-over', { date: '2026-12-02' }, ['t@x.com']),
      ev('bad', { dateTime: '2026-12-05T10:00:00Z' }, ['t@x.com']),
    ]);
    const patchAttendees = vi.fn(async (_c: string, id: string, _a: string[], _u: string) => { if (id === 'bad') throw new Error('x'); });
    const r = await removeFromUpcomingEvents({ listEvents, patchAttendees } as never, 'comm', 't@x.com', 'me@x.com', now);
    expect(listEvents).toHaveBeenCalledWith('comm', now, new Date(now.getTime() + 400 * 86400000));
    expect(patchAttendees.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      ['ok', ['b@x.com', 'c@x.com'], 'me@x.com'],
      ['bad', [], 'me@x.com'],
    ]);
    expect(r).toEqual({ updated: 1, failed: 1 });
  });
});
