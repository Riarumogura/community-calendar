import { createRoot } from 'solid-js';
import { waitFor } from '@solidjs/testing-library';
import type { CommunityConfig } from '@community-calendar/shared';
import type { GApiEvent } from '../domain/normalize';
import { AuthExpiredError, ForbiddenError } from '../google/calendar';
import { calendarApi, clearSession, setConfig, setSession } from './session';
import { loadMonth, resetMonth, useMonth } from './monthData';

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com', 'me-work'] },
    { email: 'b@example.com', name: 'B', color: '#2fb67c', calendarIds: ['b@example.com'] },
    { email: 'c@example.com', name: 'C', color: '#f2994a', calendarIds: [] },
  ],
};

const g = (id: string, start: string, end: string, emails: string[]): GApiEvent => ({
  id,
  iCalUID: `${id}@google.com`,
  etag: '"1"',
  summary: id,
  start: { dateTime: start },
  end: { dateTime: end },
  attendees: emails.map((email) => ({ email, responseStatus: 'accepted' as const })),
});

const own = (id: string, start: string, end: string, iCalUID = `${id}@google.com`): GApiEvent => ({
  id,
  iCalUID,
  etag: '"1"',
  summary: id,
  start: { dateTime: start },
  end: { dateTime: end },
});

describe('loadMonth', () => {
  test('loadMonth: メンバーごとに calendarIds 全部と共有カレンダーを取り、1人が 403 でも他の人は出る（その人は error:true）', async () => {
    const shared = [
      g('late', '2026-12-26T13:00:00+09:00', '2026-12-26T17:00:00+09:00', ['me@example.com']),
      g('bodoge', '2026-12-12T19:00:00+09:00', '2026-12-12T23:00:00+09:00', ['me@example.com', 'b@example.com']),
      g('nov', '2026-11-30T19:00:00+09:00', '2026-11-30T21:00:00+09:00', ['me@example.com']),
    ];
    const listEvents = vi.fn(async (calendarId: string, _min: Date, _max: Date): Promise<GApiEvent[]> => {
      if (calendarId === 'group-1') return shared;
      if (calendarId === 'me@example.com')
        return [
          own('work', '2026-12-14T09:00:00+09:00', '2026-12-14T18:00:00+09:00'),
          // 共有カレンダーの招待のコピー（同じ iCalUID）は二重に数えない
          own('copy', '2026-12-12T19:00:00+09:00', '2026-12-12T23:00:00+09:00', 'bodoge@google.com'),
        ];
      if (calendarId === 'me-work') return [own('meeting', '2026-12-15T10:00:00+09:00', '2026-12-15T11:00:00+09:00')];
      if (calendarId === 'b@example.com') throw new ForbiddenError('Calendar API 403');
      throw new Error(`unexpected ${calendarId}`);
    });

    const d = await loadMonth({ listEvents }, config, 2026, 12);

    expect(d.days).toHaveLength(35);
    expect(d.year).toBe(2026);
    expect(d.month).toBe(12);
    const timeMin = new Date('2026-11-29T00:00:00+09:00');
    const timeMax = new Date('2027-01-03T00:00:00+09:00');
    expect(listEvents).toHaveBeenCalledWith('group-1', timeMin, timeMax);
    expect(listEvents).toHaveBeenCalledWith('me@example.com', timeMin, timeMax);
    expect(listEvents).toHaveBeenCalledWith('me-work', timeMin, timeMax);
    expect(listEvents).toHaveBeenCalledWith('b@example.com', timeMin, timeMax);
    expect(listEvents).toHaveBeenCalledTimes(4); // C は calendarIds が空なので呼ばない

    const mine = d.byMember['me@example.com'];
    expect(mine.error).toBe(false);
    expect(mine.events.map((e) => e.id).sort()).toEqual(['bodoge', 'late', 'meeting', 'nov', 'work']);
    expect(mine.events.find((e) => e.id === 'bodoge')?.group).toBe(true);
    expect(mine.events.find((e) => e.id === 'meeting')?.calendarId).toBe('me-work');

    expect(d.byMember['b@example.com']).toEqual({ events: [], error: true });
    expect(d.byMember['c@example.com']).toEqual({ events: [], error: false });

    // その月の全体の予定だけ、開始順
    expect(d.groups.map((x) => x.id)).toEqual(['bodoge', 'late']);
    expect(d.groupsError).toBeUndefined();
  });

  test('loadMonth: トークン切れ（AuthExpiredError）はそのまま投げる', async () => {
    const listEvents = vi.fn(async (calendarId: string): Promise<GApiEvent[]> => {
      if (calendarId === 'me-work') throw new AuthExpiredError('Calendar API 401');
      return [];
    });
    await expect(loadMonth({ listEvents }, config, 2026, 12)).rejects.toBeInstanceOf(AuthExpiredError);
  });

  test('loadMonth: 共有カレンダーが読めなければ groups は空で groupsError、メンバーの予定は出る', async () => {
    const listEvents = vi.fn(async (calendarId: string): Promise<GApiEvent[]> => {
      if (calendarId === 'group-1') throw new Error('Calendar API 404');
      if (calendarId === 'me@example.com') return [own('work', '2026-12-14T09:00:00+09:00', '2026-12-14T18:00:00+09:00')];
      return [];
    });
    const d = await loadMonth({ listEvents }, config, 2026, 12);
    expect(d.groups).toEqual([]);
    expect(d.groupsError).toBe(true);
    expect(d.byMember['me@example.com'].events.map((e) => e.id)).toEqual(['work']);
    expect(d.byMember['b@example.com'].error).toBe(false);
  });
});

test('loadMonth: 月をまたぐ全体の予定は、かかっている両方の月の一覧に出る。翌月 0:00 ちょうどに終わる予定は翌月に出ない', async () => {
  const shared = [
    g('overnight', '2026-12-31T22:00:00+09:00', '2027-01-01T05:00:00+09:00', ['me@example.com']),
    g('midnight', '2026-12-31T20:00:00+09:00', '2027-01-01T00:00:00+09:00', ['me@example.com']),
    g('january', '2027-01-03T10:00:00+09:00', '2027-01-03T12:00:00+09:00', ['me@example.com']),
  ];
  const listEvents = vi.fn(async (calendarId: string) => (calendarId === 'group-1' ? shared : []));
  const ids = async (y: number, m: number) => (await loadMonth({ listEvents }, config, y, m)).groups.map((x) => x.id);
  expect(await ids(2026, 12)).toEqual(['midnight', 'overnight']);
  expect(await ids(2027, 1)).toEqual(['overnight', 'january']);
});

describe('useMonth', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // UTC では 12/31 だが JST では 2027-01-01 05:00
    vi.setSystemTime(new Date('2026-12-31T20:00:00Z'));
    resetMonth();
    setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
    setConfig(config);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearSession();
    resetMonth();
  });

  test('useMonth: 今の JST の月から始まり、月の切替・前面に戻したときに読み直す', async () => {
    vi.spyOn(calendarApi, 'listEvents').mockResolvedValue([]);
    let m!: ReturnType<typeof useMonth>;
    const dispose = createRoot((d) => {
      m = useMonth();
      return d;
    });

    expect(m.year()).toBe(2027);
    expect(m.month()).toBe(1);
    await waitFor(() => expect(m.data()?.month).toBe(1));

    m.prev();
    expect([m.year(), m.month()]).toEqual([2026, 12]);
    await waitFor(() => expect(m.data()?.month).toBe(12));
    expect(calendarApi.listEvents).toHaveBeenCalledWith(
      'group-1',
      new Date('2026-11-29T00:00:00+09:00'),
      new Date('2027-01-03T00:00:00+09:00'),
    );

    m.next();
    m.next();
    expect([m.year(), m.month()]).toEqual([2027, 2]);
    await waitFor(() => expect(m.data()?.month).toBe(2));

    const calls = vi.mocked(calendarApi.listEvents).mock.calls.length;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(vi.mocked(calendarApi.listEvents).mock.calls.length).toBeGreaterThan(calls));

    dispose();
    const after = vi.mocked(calendarApi.listEvents).mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.mocked(calendarApi.listEvents).mock.calls.length).toBe(after);
  });

  test('useMonth: goTo で指定の月へ移って読み込む（同じ月なら読み直さない）', async () => {
    vi.spyOn(calendarApi, 'listEvents').mockResolvedValue([]);
    let m!: ReturnType<typeof useMonth>;
    const dispose = createRoot((d) => {
      m = useMonth();
      return d;
    });
    await waitFor(() => expect(m.data()?.month).toBe(1));
    m.goTo(2027, 3);
    expect([m.year(), m.month()]).toEqual([2027, 3]);
    await waitFor(() => expect(m.data()?.month).toBe(3));
    const calls = vi.mocked(calendarApi.listEvents).mock.calls.length;
    m.goTo(2027, 3);
    expect(vi.mocked(calendarApi.listEvents).mock.calls.length).toBe(calls);
    dispose();
  });
});
