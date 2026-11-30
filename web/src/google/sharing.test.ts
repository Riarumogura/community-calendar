import { ensureSharing, shareCommunityCalendar, type SharingApi } from './sharing';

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
