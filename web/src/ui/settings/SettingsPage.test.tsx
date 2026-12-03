import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import { RelayError } from '../../relay/client';
import { ensureSharing } from '../../google/sharing';
import { runAclSync } from '../../state/aclSync';
import { resetMonth } from '../../state/monthData';
import { calendarApi, clearSession, relay, setConfig, setSession } from '../../state/session';
import MonthPage from '../month/MonthPage';
import SettingsPage from './SettingsPage';

window.scrollTo = vi.fn();

vi.mock('../../google/sharing', () => ({ ensureSharing: vi.fn(async () => ({ added: 0 })) }));
vi.mock('../../state/aclSync', async (orig) => ({
  ...(await orig<typeof import('../../state/aclSync')>()),
  runAclSync: vi.fn(async () => {}),
}));

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
    { email: 'adm@example.com', name: '管理', color: '#2fb67c', calendarIds: [], role: 'admin' },
    { email: 'mem@example.com', name: 'メンバー', color: '#f2994a', calendarIds: [], role: 'member' },
    { email: 'view@example.com', name: '閲覧', color: '#c45ad8', calendarIds: [], role: 'viewer' },
  ],
  settings: { membersCanCreate: true, membersCanEditOthers: false },
};

const NOTE =
  '『自分が作った予定だけ』の制限はこのアプリの中だけで有効です。共有カレンダーに書き込める人は、Google カレンダーから直接なら他の人の予定も変更・削除できます';

function setup(as = 'me@example.com', start = '/settings') {
  const c = config.members.find((m) => m.email === as)!;
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: as, name: c.name });
  setConfig(config);
  vi.spyOn(calendarApi, 'listEvents').mockResolvedValue([]);
  vi.spyOn(calendarApi, 'listOwnedCalendars').mockResolvedValue([
    { id: 'me@example.com', summary: 'me@example.com', primary: true },
    { id: 'work-id', summary: '仕事', primary: false },
    { id: 'group-1', summary: 'テスト会', primary: false },
  ]);
  const history = createMemoryHistory();
  history.set({ value: start });
  const onAuthExpired = vi.fn();
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/" component={() => <MonthPage onAuthExpired={vi.fn()} />} />
      <Route path="/settings" component={() => <SettingsPage onAuthExpired={onAuthExpired} />} />
    </MemoryRouter>
  ));
  return { onAuthExpired };
}

beforeEach(() => {
  resetMonth();
  vi.mocked(ensureSharing).mockClear();
  vi.mocked(runAclSync).mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
  resetMonth();
});

describe('SettingsPage', () => {
  test('歯車から /settings に移り、「自分の設定」と「コミュニティの設定」が出る', async () => {
    setup('me@example.com', '/');
    fireEvent.click(screen.getByRole('button', { name: '設定' }));
    expect(await screen.findByRole('heading', { name: '自分の設定' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'コミュニティの設定' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(await screen.findByRole('button', { name: '前の月' })).toBeTruthy();
  });

  test('自分の設定: 保存で patchMe が呼ばれ、ensureSharing で他のメンバーに共有される（外したカレンダーの案内あり）', async () => {
    setup();
    const updated = {
      ...config,
      members: config.members.map((m) =>
        m.email === 'me@example.com' ? { ...m, name: '新名', calendarIds: ['me@example.com', 'work-id'] } : m,
      ),
    };
    const patchMe = vi.spyOn(relay, 'patchMe').mockResolvedValue(updated);
    const name = (await screen.findByLabelText('名前')) as HTMLInputElement;
    expect(name.value).toBe('自分');
    await screen.findByLabelText('仕事');
    expect(screen.queryByLabelText('テスト会')).toBeNull(); // コミュニティのカレンダーは選ばせない
    expect((screen.getByLabelText(/me@example\.com（メイン）/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('選ぶのをやめたカレンダーの共有は、Google カレンダーの設定から外せます')).toBeTruthy();
    fireEvent.input(name, { target: { value: ' 新名 ' } });
    fireEvent.click(screen.getByLabelText('仕事'));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(patchMe).toHaveBeenCalledWith({ name: '新名', calendarIds: ['me@example.com', 'work-id'] }));
    await waitFor(() =>
      expect(ensureSharing).toHaveBeenCalledWith(
        calendarApi,
        ['me@example.com', 'work-id'],
        ['adm@example.com', 'mem@example.com', 'view@example.com'],
        'me@example.com',
      ),
    );
  });

  test('自分の設定: 名前が空だと保存できない', async () => {
    setup();
    const patchMe = vi.spyOn(relay, 'patchMe');
    const name = await screen.findByLabelText('名前');
    fireEvent.input(name, { target: { value: '  ' } });
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
    expect(patchMe).not.toHaveBeenCalled();
  });

  test('設定を変えたら、オフライン起動用の控え（cc.config.v1）も新しくなる', async () => {
    localStorage.clear();
    setup();
    vi.spyOn(relay, 'patchSettings').mockImplementation(async (p) => ({ ...config, settings: { ...config.settings!, ...p } }));
    fireEvent.click(await screen.findByLabelText('メンバーも全体の予定を作れる'));
    await waitFor(() => expect(JSON.parse(localStorage.getItem('cc.config.v1')!).settings.membersCanCreate).toBe(false));
  });

  test.each(['me@example.com', 'adm@example.com'])('コミュニティの設定: %s は切り替えを変えられ patchSettings を呼ぶ', async (who) => {
    setup(who);
    const patch = vi
      .spyOn(relay, 'patchSettings')
      .mockImplementation(async (p) => ({ ...config, settings: { ...config.settings!, ...p } }));
    const create = (await screen.findByLabelText('メンバーも全体の予定を作れる')) as HTMLInputElement;
    expect(create.checked).toBe(true);
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ membersCanCreate: false }));
    fireEvent.click(screen.getByLabelText('誰の予定でも'));
    await waitFor(() => expect(patch).toHaveBeenCalledWith({ membersCanEditOthers: true }));
    expect((screen.getByLabelText('自分が作った予定だけ') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('誰の予定でも') as HTMLInputElement).checked).toBe(true);
  });

  test.each(['mem@example.com', 'view@example.com'])('コミュニティの設定: %s には読み取り専用で表示', async (who) => {
    setup(who);
    const patch = vi.spyOn(relay, 'patchSettings');
    const create = (await screen.findByLabelText('メンバーも全体の予定を作れる')) as HTMLInputElement;
    expect(create.disabled).toBe(true);
    expect((screen.getByLabelText('自分が作った予定だけ') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('誰の予定でも') as HTMLInputElement).disabled).toBe(true);
    expect(patch).not.toHaveBeenCalled();
  });

  test('権限の注記の文言が出る', async () => {
    setup('mem@example.com');
    expect(await screen.findByText(NOTE)).toBeTruthy();
  });

  test('切り替えのあと runAclSync が呼ばれる', async () => {
    setup();
    const next = { ...config, settings: { membersCanCreate: false, membersCanEditOthers: false } };
    vi.spyOn(relay, 'patchSettings').mockResolvedValue(next);
    fireEvent.click(await screen.findByLabelText('メンバーも全体の予定を作れる'));
    await waitFor(() => expect(runAclSync).toHaveBeenCalledWith(next, 'me@example.com'));
  });

  test('403 は権限の文言、他の失敗は保存の失敗を出す', async () => {
    setup();
    const patch = vi.spyOn(relay, 'patchSettings').mockRejectedValueOnce(new RelayError('no', 403, 'forbidden'));
    fireEvent.click(await screen.findByLabelText('メンバーも全体の予定を作れる'));
    expect(await screen.findByText('設定を変更する権限がありません')).toBeTruthy();
    patch.mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByLabelText('メンバーも全体の予定を作れる'));
    expect(await screen.findByText('保存できませんでした。もう一度お試しください')).toBeTruthy();
    expect(runAclSync).not.toHaveBeenCalled();
  });

  test('自分の設定: カレンダーを1つも選ばないと保存できず、案内が出る', async () => {
    setup();
    const patchMe = vi.spyOn(relay, 'patchMe');
    const main = await screen.findByLabelText(/me@example\.com（メイン）/);
    fireEvent.click(main);
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('カレンダーを1つ以上選んでください')).toBeTruthy();
    expect(patchMe).not.toHaveBeenCalled();
  });

  test('失敗したら、切り替えの表示は保存されている値に戻る', async () => {
    setup();
    const patch = vi.spyOn(relay, 'patchSettings').mockRejectedValueOnce(new RelayError('no', 403, 'forbidden'));
    const create = (await screen.findByLabelText('メンバーも全体の予定を作れる')) as HTMLInputElement;
    fireEvent.click(create);
    await screen.findByText('設定を変更する権限がありません');
    expect(create.checked).toBe(true);
    patch.mockRejectedValueOnce(new Error('boom'));
    const all = screen.getByLabelText('誰の予定でも') as HTMLInputElement;
    fireEvent.click(all);
    await screen.findByText('保存できませんでした。もう一度お試しください');
    expect(all.checked).toBe(false);
    expect((screen.getByLabelText('自分が作った予定だけ') as HTMLInputElement).checked).toBe(true);
  });
});
