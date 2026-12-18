import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import type { GApiEvent } from '../../domain/normalize';
import { calendarApi, clearSession, setConfig, setSession } from '../../state/session';
import { resetMonth } from '../../state/monthData';
import DayPage from './DayPage';

// ルーターの遷移時スクロール（jsdom 未実装）
window.scrollTo = vi.fn();

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
    { email: 'b@example.com', name: 'ビー', color: '#2fb67c', calendarIds: ['b@example.com'] },
    { email: 'c@example.com', name: 'シー', color: '#f2994a', calendarIds: ['c@example.com'] },
  ],
};

const ev = (id: string, summary: string | undefined, start: string, end: string, extra: Partial<GApiEvent> = {}): GApiEvent => ({
  id,
  iCalUID: `${id}@google.com`,
  etag: '"1"',
  summary,
  start: { dateTime: start },
  end: { dateTime: end },
  ...extra,
});

const bodoge = ev('bodoge', 'ボドゲ会', '2026-12-12T19:00:00+09:00', '2026-12-12T23:00:00+09:00', {
  attendees: [
    { email: 'me@example.com', responseStatus: 'accepted' },
    { email: 'b@example.com', responseStatus: 'accepted' },
    { email: 'c@example.com', responseStatus: 'declined' },
  ],
});

const byCal: Record<string, GApiEvent[]> = {
  'group-1': [bodoge],
  'me@example.com': [
    ev('lunch', 'ランチ', '2026-12-12T12:00:00+09:00', '2026-12-12T13:00:00+09:00'),
    ev('secret', undefined, '2026-12-12T15:00:00+09:00', '2026-12-12T16:00:00+09:00'),
    ev('declinedMine', '行かない会', '2026-12-12T09:00:00+09:00', '2026-12-12T10:00:00+09:00', {
      attendees: [{ email: 'me@example.com', self: true, responseStatus: 'declined' }],
    }),
  ],
  'b@example.com': [
    {
      id: 'bday',
      iCalUID: 'bday@google.com',
      etag: '"1"',
      summary: 'Cの誕生日',
      transparency: 'transparent',
      start: { date: '2026-12-12' },
      end: { date: '2026-12-13' },
    },
    ev('free', '空きの予定', '2026-12-12T10:00:00+09:00', '2026-12-12T11:00:00+09:00', { transparency: 'transparent' }),
  ],
  'c@example.com': [],
};

function setup(date = '2026-12-12', listEvents?: typeof calendarApi.listEvents) {
  vi.spyOn(calendarApi, 'listEvents').mockImplementation(listEvents ?? (async (id) => byCal[id] ?? []));
  const history = createMemoryHistory();
  history.set({ value: `/day/${date}` });
  const onAuthExpired = vi.fn();
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/day/:date" component={() => <DayPage onAuthExpired={onAuthExpired} />} />
      <Route path="/" component={() => <p>月表示</p>} />
      <Route path="/event/new" component={() => <p>新規</p>} />
      <Route path="/event/:id" component={() => <p>編集</p>} />
    </MemoryRouter>
  ));
  return { history, onAuthExpired };
}

const col = (name: string) => document.querySelector<HTMLElement>(`.day-col[data-member="${name}"]`)!;

beforeEach(() => {
  resetMonth();
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
  setConfig(config);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearSession();
  resetMonth();
});

describe('DayPage', () => {
  test('DayPage: メンバー数の列。予定はタイトルと「19:00–23:00」だけ。非公開は「予定あり」', async () => {
    setup();
    expect(screen.getByText('読み込み中…')).toBeTruthy();
    await screen.findByRole('heading', { name: '12月12日(土)' });
    await waitFor(() => expect(document.querySelectorAll('.day-col').length).toBe(3));
    expect(col('自分')).toBeTruthy();
    const mine = col('自分');
    const boardgame = within(mine).getByText('ボドゲ会').closest('.day-ev')!;
    expect(boardgame.textContent).toBe('ボドゲ会19:00–23:00');
    const lunch = within(mine).getByText('ランチ').closest('.day-ev')!;
    expect(lunch.textContent).toBe('ランチ12:00–13:00');
    expect(lunch.tagName).not.toBe('BUTTON');
    expect(within(mine).getByText('予定あり').closest('.day-ev')!.textContent).toBe('予定あり15:00–16:00');
    // 自分が「いいえ」と返事した個人の予定は出さない
    expect(within(mine).queryByText('行かない会')).toBeNull();
  });

  test('DayPage: 全体の予定は赤。「いいえ」の人の列では枠線だけの薄い表示', async () => {
    setup();
    await screen.findByText('ランチ');
    const red = within(col('自分')).getByText('ボドゲ会').closest('.day-ev') as HTMLElement;
    expect(red.style.getPropertyValue('--ev-color')).toBe('#e5484d');
    expect(red.classList.contains('day-ev--declined')).toBe(false);
    const declined = within(col('シー')).getByText('ボドゲ会').closest('.day-ev') as HTMLElement;
    expect(declined.classList.contains('day-ev--declined')).toBe(true);
    // 個人の予定はメンバーの色
    const lunch = within(col('自分')).getByText('ランチ').closest('.day-ev') as HTMLElement;
    expect(lunch.style.getPropertyValue('--ev-color')).toBe('#4f7cff');
  });

  test('DayPage: 空き時間表示の予定は薄く出し、終日の予定は「終日」の帯に出す', async () => {
    setup();
    await screen.findByText('ランチ');
    const free = within(col('ビー')).getByText('空きの予定').closest('.day-ev')!;
    expect(free.classList.contains('day-ev--free')).toBe(true);
    const strip = document.querySelector('.day-head__cell[data-member="ビー"] .day-col__allday')!;
    expect(strip.textContent).toContain('Cの誕生日');
    expect(document.querySelector('.day-head__cell[data-member="自分"]')!.textContent).not.toContain('Cの誕生日');
  });

  test('DayPage: 全体の予定を押すと /event/:id、［＋ 予定を作る］で /event/new?date=その日、［戻る］で月表示', async () => {
    const { history } = setup();
    await screen.findByText('ランチ');
    fireEvent.click(within(col('自分')).getByText('ボドゲ会').closest('button')!);
    await screen.findByText('編集');
    expect(history.get()).toBe('/event/bodoge');
    cleanup();

    const second = setup();
    await screen.findByText('ランチ');
    fireEvent.click(screen.getByRole('button', { name: '＋ 予定を作る' }));
    await screen.findByText('新規');
    expect(second.history.get()).toBe('/event/new?date=2026-12-12');
    cleanup();

    setup();
    fireEvent.click(await screen.findByRole('button', { name: '戻る' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
  });

  test('DayPage: 読み込めないメンバーの列は「読み込めません」', async () => {
    setup('2026-12-12', async (id) => {
      if (id === 'c@example.com') throw new Error('403');
      return byCal[id] ?? [];
    });
    await screen.findByText('ランチ');
    expect(within(col('シー')).getByText('読み込めません')).toBeTruthy();
    expect(within(col('自分')).queryByText('読み込めません')).toBeNull();
  });

  test('DayPage: ［予定を読み直す］を押すと読み直す', async () => {
    setup();
    expect(await screen.findByText('ランチ')).toBeTruthy();
    const button = () => screen.getByRole('button', { name: '予定を読み直す' }) as HTMLButtonElement;
    await waitFor(() => expect(button().getAttribute('aria-disabled')).toBe('false'));
    const list = vi.mocked(calendarApi.listEvents);
    const before = list.mock.calls.length;
    fireEvent.click(button());
    await waitFor(() => expect(list.mock.calls.length).toBe(before * 2));
  });

  test('DayPage: 日付が正しくなければ案内と［戻る］', async () => {
    setup('2026-13-45');
    expect(await screen.findByText('日付が正しくありません')).toBeTruthy();
    expect(screen.getByRole('button', { name: '戻る' })).toBeTruthy();
  });

  test('DayPage: 読み込み済みの月と違う月の日なら goTo でその月を読む', async () => {
    setup('2027-03-05');
    await screen.findByRole('heading', { name: '3月5日(金)' });
    await waitFor(() => expect(document.querySelectorAll('.day-col').length).toBe(3));
    const mins = vi.mocked(calendarApi.listEvents).mock.calls.map((c) => c[1].getTime());
    expect(mins).toContain(new Date('2027-02-28T00:00:00+09:00').getTime());
  });

  test('DayPage: 今日なら現在時刻の赤い線を出す', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-12T10:30:00+09:00'));
    setup();
    await screen.findByText('ランチ');
    const line = document.querySelector<HTMLElement>('.day-now')!;
    expect(line).toBeTruthy();
    expect(line.style.top).toBe(`${(630 / 60) * 48}px`);
    cleanup();
    vi.setSystemTime(new Date('2026-12-13T10:30:00+09:00'));
    setup();
    await screen.findByText('ランチ');
    expect(document.querySelector('.day-now')).toBeNull();
  });

  test('DayPage: 閲覧のみ・作成オフのメンバーには［＋ 予定を作る］が出ない', async () => {
    const me = (role: 'viewer' | 'member') => ({
      ...config,
      ownerEmail: 'owner@example.com',
      settings: { membersCanCreate: false, membersCanEditOthers: false },
      members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, role } : m)),
    });
    for (const role of ['viewer', 'member'] as const) {
      setConfig(me(role));
      setup();
      await screen.findByText('ランチ');
      expect(screen.queryByRole('button', { name: '＋ 予定を作る' })).toBeNull();
      cleanup();
    }
  });
});
