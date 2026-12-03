import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import { setFlash } from '../../state/flash';
import { resetMonth } from '../../state/monthData';
import { setAclSyncState } from '../../state/aclSync';
import { calendarApi, clearSession, setConfig, setSession } from '../../state/session';
import MonthPage from './MonthPage';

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
  ],
};

function setup(listEvents?: typeof calendarApi.listEvents) {
  const list = vi.spyOn(calendarApi, 'listEvents').mockImplementation(listEvents ?? (async () => []));
  const history = createMemoryHistory();
  history.set({ value: '/' });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/" component={() => <MonthPage onAuthExpired={vi.fn()} />} />
    </MemoryRouter>
  ));
  return { list };
}

const reloadButton = () => screen.getByRole('button', { name: '予定を読み直す' }) as HTMLButtonElement;

beforeEach(() => {
  resetMonth();
  setFlash(null);
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
  setConfig(config);
});
afterEach(() => {
  setAclSyncState({ status: 'idle', failed: [] });
  cleanup();
  vi.restoreAllMocks();
  clearSession();
  resetMonth();
  setFlash(null);
});

describe('MonthPage', () => {
  test('MonthPage: ［予定を読み直す］を押すと各メンバーのカレンダーを読み直す', async () => {
    const { list } = setup();
    await waitFor(() => expect(reloadButton().getAttribute('aria-disabled')).toBe('false'));
    const before = list.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    fireEvent.click(reloadButton());
    await waitFor(() => expect(list.mock.calls.length).toBe(before * 2));
    const again = list.mock.calls.slice(before).map((c) => c[0]);
    expect(again).toEqual(expect.arrayContaining(['group-1', 'me@example.com', 'b@example.com']));
  });

  test('MonthPage: 読み込み中は［予定を読み直す］が押せない（フォーカスが外れないよう disabled ではなく aria-disabled）', async () => {
    const { list } = setup(() => new Promise(() => {}));
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(reloadButton().getAttribute('aria-disabled')).toBe('true');
    expect(reloadButton().disabled).toBe(false);
    const n = list.mock.calls.length;
    fireEvent.click(reloadButton());
    expect(list.mock.calls.length).toBe(n);
  });

  test('MonthPage: 閲覧のみ・作成オフのメンバーには［＋ 予定を作る］が出ない', async () => {
    setConfig({
      ...config,
      ownerEmail: 'owner@example.com',
      members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, role: 'viewer' as const } : m)),
    });
    setup();
    await screen.findByRole('heading', { name: /月の全体の予定/ });
    expect(screen.queryByRole('button', { name: '＋ 予定を作る' })).toBeNull();
    cleanup();
    setConfig({
      ...config,
      ownerEmail: 'owner@example.com',
      settings: { membersCanCreate: false, membersCanEditOthers: false },
      members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, role: 'member' as const } : m)),
    });
    setup();
    await screen.findByRole('heading', { name: /月の全体の予定/ });
    expect(screen.queryByRole('button', { name: '＋ 予定を作る' })).toBeNull();
  });
});

test('ACL 同期の失敗はオーナーの歯車に印と aria-label で出る。正常時は「設定」', async () => {
  setup();
  expect(screen.getByRole('button', { name: '設定' })).toBeTruthy();
  setAclSyncState({ status: 'failed', failed: ['b@example.com'] });
  const b = await screen.findByRole('button', { name: '設定（Google への反映に失敗）' });
  expect(b.textContent).toContain('!');
  setAclSyncState({ status: 'ok', failed: [] });
  expect(await screen.findByRole('button', { name: '設定' })).toBeTruthy();
});

test('同期を担当しない人（メンバー）の歯車には失敗の印を出さない', async () => {
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'b@example.com', name: 'ビー' });
  setup();
  setAclSyncState({ status: 'failed', failed: [] });
  expect(screen.getByRole('button', { name: '設定' })).toBeTruthy();
});
