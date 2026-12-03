import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import { setFlash } from '../../state/flash';
import { resetMonth } from '../../state/monthData';
import { AuthExpiredError } from '../../google/calendar';
import { calendarApi, clearSession, relay, setConfig, setSession } from '../../state/session';
import NewEventPage from './NewEventPage';

window.scrollTo = vi.fn();

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
    { email: 'a@example.com', name: 'A', color: '#2fb67c', calendarIds: ['a@example.com'] },
  ],
};

const EMAIL_LABEL = '参加者に Google からメールでも知らせる';
const DISCORD_LABEL = 'Discord のチャンネルにもお知らせする';

function setup() {
  vi.spyOn(calendarApi, 'listEvents').mockResolvedValue([]);
  const insert = vi
    .spyOn(calendarApi, 'insertGroupEvent')
    .mockResolvedValue({ id: 'new', iCalUID: 'new@google.com', etag: '"1"', start: {}, end: {} });
  const notify = vi.spyOn(relay, 'notify').mockResolvedValue(true);
  const history = createMemoryHistory();
  history.set({ value: '/event/new?date=2030-12-12' });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/event/new" component={NewEventPage} />
      <Route path="/" component={() => <p>月表示</p>} />
    </MemoryRouter>
  ));
  return { insert, notify };
}

beforeEach(() => {
  resetMonth();
  setFlash(null);
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
  setConfig(config);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
  resetMonth();
  setFlash(null);
});

describe('NewEventPage', () => {
  test('NewEventPage: メールのチェックは最初オフで、ボタンは「作成する」。そのまま作ると sendEmail=false', async () => {
    const { insert } = setup();
    const check = screen.getByRole('checkbox', { name: EMAIL_LABEL }) as HTMLInputElement;
    expect(check.checked).toBe(false);
    expect(screen.queryByRole('button', { name: '作成して招待を送る' })).toBeNull();
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.mock.calls[0][2]).toBe(false);
  });

  test('NewEventPage: チェックを入れるとボタンが「作成して招待を送る」になり sendEmail=true', async () => {
    const { insert } = setup();
    fireEvent.click(screen.getByRole('checkbox', { name: EMAIL_LABEL }));
    expect(screen.queryByRole('button', { name: '作成する' })).toBeNull();
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成して招待を送る' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(insert.mock.calls[0][2]).toBe(true);
  });

  test('NewEventPage: ログインの期限切れで［もう一度ログイン］待ちの間は、メールのチェックを変えられない', async () => {
    const { insert } = setup();
    insert.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
    fireEvent.click(screen.getByRole('checkbox', { name: EMAIL_LABEL }));
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成して招待を送る' }));
    expect(await screen.findByText('ログインの有効期限が切れました')).toBeTruthy();
    const check = screen.getByRole('checkbox', { name: EMAIL_LABEL }) as HTMLInputElement;
    expect(check.checked).toBe(true);
    expect(check.disabled).toBe(true);
  });
  test('NewEventPage: Discord のチェックは最初オフで、そのまま作ると Discord に投稿しない', async () => {
    const { insert, notify } = setup();
    const check = screen.getByRole('checkbox', { name: DISCORD_LABEL }) as HTMLInputElement;
    expect(check.checked).toBe(false);
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  test('NewEventPage: Discord のチェックを入れて作ると notify(created)。メールは送らないまま', async () => {
    const { insert, notify } = setup();
    fireEvent.click(screen.getByRole('checkbox', { name: DISCORD_LABEL }));
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' }));
    expect(insert.mock.calls[0][2]).toBe(false);
  });

  test('NewEventPage: Discord のチェックはメールのチェックより上にある', () => {
    setup();
    const labels = screen.getAllByRole('checkbox').map((c) => c.closest('label')?.textContent);
    expect(labels.indexOf(DISCORD_LABEL)).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf(DISCORD_LABEL)).toBeLessThan(labels.indexOf(EMAIL_LABEL));
  });

  test('NewEventPage: ［もう一度ログイン］待ちの間は Discord のチェックも変えられない', async () => {
    const { insert } = setup();
    insert.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
    fireEvent.click(screen.getByRole('checkbox', { name: DISCORD_LABEL }));
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('ログインの有効期限が切れました')).toBeTruthy();
    const check = screen.getByRole('checkbox', { name: DISCORD_LABEL }) as HTMLInputElement;
    expect(check.checked).toBe(true);
    expect(check.disabled).toBe(true);
  });

  test('NewEventPage: 閲覧のみが直接開くと「予定を作る権限がありません」と［戻る］だけ', async () => {
    setConfig({
      ...config,
      ownerEmail: 'owner@example.com',
      members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, role: 'viewer' as const } : m)),
    });
    setup();
    expect(screen.getByText('予定を作る権限がありません')).toBeTruthy();
    expect(screen.queryByLabelText('タイトル')).toBeNull();
    expect(screen.queryByRole('button', { name: '作成する' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
  });
});
