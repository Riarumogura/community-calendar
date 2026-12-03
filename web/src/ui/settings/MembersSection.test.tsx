import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import type { CommunityConfig } from '@community-calendar/shared';
import { AuthExpiredError } from '../../google/calendar';
import { removeFromUpcomingEvents } from '../../google/sharing';
import { RelayError } from '../../relay/client';
import { runAclSync, setAclSyncState } from '../../state/aclSync';
import { calendarApi, clearSession, relay, setConfig, setFromCache, setSession } from '../../state/session';
import AclStatus from './AclStatus';
import MembersSection from './MembersSection';

vi.mock('../../google/sharing', () => ({
  removeFromUpcomingEvents: vi.fn(async () => ({ updated: 0, failed: 0 })),
}));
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
    { email: 'mem@example.com', name: '一般', color: '#f2994a', calendarIds: [], role: 'member' },
    { email: 'view@example.com', name: '閲覧', color: '#c45ad8', calendarIds: [], role: 'viewer' },
  ],
  settings: { membersCanCreate: true, membersCanEditOthers: false },
  limits: { maxMembers: 5 },
};

function setup(as = 'me@example.com', cfg = config) {
  const c = cfg.members.find((m) => m.email === as)!;
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: as, name: c.name });
  setConfig(cfg);
  const onAuthExpired = vi.fn();
  render(() => (
    <>
      <AclStatus />
      <MembersSection onAuthExpired={onAuthExpired} />
    </>
  ));
  return { onAuthExpired };
}
const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

beforeEach(() => {
  vi.mocked(runAclSync).mockClear();
  vi.mocked(removeFromUpcomingEvents).mockReset();
  vi.mocked(removeFromUpcomingEvents).mockResolvedValue({ updated: 0, failed: 0 });
  setAclSyncState({ status: 'idle', failed: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
  setFromCache(false);
});

describe('MembersSection', () => {
  test('一覧に名前・メール・役割。オーナーには追加フォームと各行の操作がある', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'メンバー' })).toBeTruthy();
    expect(within(row('自分')).getByText('オーナー')).toBeTruthy();
    expect(within(row('自分')).getByText('me@example.com')).toBeTruthy();
    expect(within(row('管理')).getByText('管理者')).toBeTruthy();
    expect(within(row('閲覧')).getByText('閲覧のみ')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'メンバーを追加' })).toBeTruthy();
    expect(within(row('一般')).getByRole('button', { name: '外す' })).toBeTruthy();
    expect(within(row('自分')).queryByRole('button')).toBeNull();
    expect(within(row('自分')).queryByRole('combobox')).toBeNull();
  });

  test('メンバー・閲覧のみには一覧だけで、操作もフォームも出ない', () => {
    setup('mem@example.com');
    expect(screen.getByText('メンバー', { selector: 'span' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'メンバーを追加' })).toBeNull();
    expect(screen.queryByRole('button', { name: '外す' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  test('管理者の役割の選択肢は member/viewer だけ。管理者・オーナー・自分の行は変更不可', () => {
    setup('adm@example.com');
    const sel = within(row('一般')).getByRole('combobox') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['member', 'viewer']);
    expect(within(row('管理')).queryByRole('combobox')).toBeNull();
    expect(within(row('管理')).queryByRole('button', { name: '外す' })).toBeNull();
    expect(within(row('自分')).queryByRole('combobox')).toBeNull();
    expect(within(row('自分')).queryByRole('button', { name: '外す' })).toBeNull();
    expect(within(row('一般')).getByRole('button', { name: '外す' })).toBeTruthy();
    const add = screen.getByLabelText('役割') as HTMLSelectElement;
    expect([...add.options].map((o) => o.value)).toEqual(['member', 'viewer']);
  });

  test('オーナーの選択肢は admin/member/viewer、追加の既定は member', () => {
    setup();
    const sel = within(row('一般')).getByRole('combobox') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['admin', 'member', 'viewer']);
    const add = screen.getByLabelText('役割') as HTMLSelectElement;
    expect([...add.options].map((o) => o.value)).toEqual(['admin', 'member', 'viewer']);
    expect(add.value).toBe('member');
  });

  test('上限に達すると［メンバーを追加］を押せず、上限の文言が出る', () => {
    setup('me@example.com', { ...config, limits: { maxMembers: 4 } });
    expect((screen.getByRole('button', { name: 'メンバーを追加' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('人数の上限（4人）に達しています')).toBeTruthy();
  });

  test('追加すると addMember → runAclSync → 案内と参加用 URL のコピー', async () => {
    setup();
    const next = {
      ...config,
      members: [...config.members, { email: 'new@example.com', name: '新', color: '#111', calendarIds: [], role: 'member' as const }],
    };
    const add = vi.spyOn(relay, 'addMember').mockResolvedValue(next);
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const input = screen.getByLabelText('メールアドレス') as HTMLInputElement;
    fireEvent.input(input, { target: { value: ' new@example.com ' } });
    fireEvent.click(screen.getByRole('button', { name: 'メンバーを追加' }));
    await waitFor(() => expect(add).toHaveBeenCalledWith('new@example.com', 'member'));
    await waitFor(() => expect(runAclSync).toHaveBeenCalledWith(next, 'me@example.com'));
    expect(await screen.findByText('新しいメンバーは、オーナーが Google Cloud のテストユーザーに登録するまでログインできません')).toBeTruthy();
    expect(screen.getByText('参加用 URL を Discord などで送ってください')).toBeTruthy();
    expect(screen.getByText('https://app.example.test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'コピー' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://app.example.test'));
    expect(input.value).toBe('');
  });

  test.each([
    [new RelayError('x', 409, 'exists'), 'すでにメンバーです'],
    [new RelayError('x', 409, 'limit_reached'), '人数の上限に達しています'],
    [new RelayError('x', 403, 'forbidden'), '権限がありません'],
    [new Error('boom'), '追加できませんでした。もう一度お試しください'],
  ])('追加の失敗 %#: 文言が出て runAclSync は呼ばれない', async (err, msg) => {
    setup();
    vi.spyOn(relay, 'addMember').mockRejectedValue(err);
    fireEvent.input(screen.getByLabelText('メールアドレス'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'メンバーを追加' }));
    expect(await screen.findByText(msg)).toBeTruthy();
    expect(runAclSync).not.toHaveBeenCalled();
  });

  test('追加で認証切れなら onAuthExpired', async () => {
    const { onAuthExpired } = setup();
    vi.spyOn(relay, 'addMember').mockRejectedValue(new AuthExpiredError());
    fireEvent.input(screen.getByLabelText('メールアドレス'), { target: { value: 'a@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'メンバーを追加' }));
    await waitFor(() => expect(onAuthExpired).toHaveBeenCalled());
  });

  test('役割を member に変えると確認なしで setRole → runAclSync', async () => {
    setup();
    const next = { ...config, members: config.members.map((m) => (m.email === 'view@example.com' ? { ...m, role: 'member' as const } : m)) };
    const setRole = vi.spyOn(relay, 'setRole').mockResolvedValue(next);
    fireEvent.change(within(row('閲覧')).getByRole('combobox'), { target: { value: 'member' } });
    await waitFor(() => expect(setRole).toHaveBeenCalledWith('view@example.com', 'member'));
    await waitFor(() => expect(runAclSync).toHaveBeenCalledWith(next, 'me@example.com'));
  });

  test('閲覧のみに下げるときは確認ダイアログ。キャンセルなら呼ばれず選択は元に戻る', async () => {
    setup();
    const setRole = vi.spyOn(relay, 'setRole');
    const sel = within(row('一般')).getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: 'viewer' } });
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('一般さんを閲覧のみにしますか？')).toBeTruthy();
    expect(within(dialog).getByText('一般さんは全体の予定を作成・変更・削除できなくなります')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(setRole).not.toHaveBeenCalled();
    expect(sel.value).toBe('member');
  });

  test('閲覧のみへの確認を進めると setRole', async () => {
    setup();
    const setRole = vi.spyOn(relay, 'setRole').mockResolvedValue(config);
    fireEvent.change(within(row('一般')).getByRole('combobox'), { target: { value: 'viewer' } });
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '閲覧のみにする' }));
    await waitFor(() => expect(setRole).toHaveBeenCalledWith('mem@example.com', 'viewer'));
  });

  test('役割変更が失敗したら選択は保存された値に戻り、文言が出る', async () => {
    setup();
    vi.spyOn(relay, 'setRole').mockRejectedValue(new RelayError('x', 403, 'forbidden'));
    const sel = within(row('一般')).getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: 'admin' } });
    expect(await screen.findByText('権限がありません')).toBeTruthy();
    expect(sel.value).toBe('member');
    expect(runAclSync).not.toHaveBeenCalled();
  });

  test('外すときは確認ダイアログ（注記つき）。キャンセルなら呼ばれない', async () => {
    setup();
    const remove = vi.spyOn(relay, 'removeMember');
    fireEvent.click(within(row('一般')).getByRole('button', { name: '外す' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('一般さんをコミュニティから外しますか？')).toBeTruthy();
    expect(within(dialog).getByText('一般さんは全体の予定を作成・変更・削除できなくなります')).toBeTruthy();
    expect(within(dialog).getByText('この人がメンバーに共有しているカレンダーは、本人が Google カレンダーで共有をやめるまで残ります')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(remove).not.toHaveBeenCalled();
  });

  test('外すと removeMember → runAclSync → removeFromUpcomingEvents。全部成功なら追加の表示なし', async () => {
    setup();
    const next = { ...config, members: config.members.filter((m) => m.email !== 'mem@example.com') };
    const remove = vi.spyOn(relay, 'removeMember').mockResolvedValue(next);
    fireEvent.click(within(row('一般')).getByRole('button', { name: '外す' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '外す' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('mem@example.com'));
    await waitFor(() => expect(runAclSync).toHaveBeenCalledWith(next, 'me@example.com'));
    await waitFor(() =>
      expect(removeFromUpcomingEvents).toHaveBeenCalledWith(calendarApi, 'group-1', 'mem@example.com', 'me@example.com', expect.any(Date)),
    );
    await waitFor(() => expect(screen.queryByText('一般')).toBeNull());
    expect(screen.queryByText(/件の予定から外せませんでした/)).toBeNull();
  });

  test('外せなかった予定があれば件数と［もう一度試す］。再実行できる', async () => {
    setup();
    const next = { ...config, members: config.members.filter((m) => m.email !== 'mem@example.com') };
    vi.spyOn(relay, 'removeMember').mockResolvedValue(next);
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 1, failed: 2 });
    fireEvent.click(within(row('一般')).getByRole('button', { name: '外す' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '外す' }));
    expect(await screen.findByText('一般さん: 2件の予定から外せませんでした')).toBeTruthy();
    vi.mocked(removeFromUpcomingEvents).mockRejectedValueOnce(new Error('net'));
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(removeFromUpcomingEvents).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('一般さん: 外せなかった予定があります')).toBeTruthy();
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 3, failed: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(screen.queryByText(/一般さん: /)).toBeNull());
  });
});

describe('外せなかった予定の通知は人ごとに残る', () => {
  const two: CommunityConfig = {
    ...config,
    limits: { maxMembers: 8 },
    members: [...config.members, { email: 'b@example.com', name: '二人目', color: '#222', calendarIds: [], role: 'member' }],
  };
  const without = (c: CommunityConfig, e: string) => ({ ...c, members: c.members.filter((m) => m.email !== e) });
  async function removeRow(name: string, result: CommunityConfig) {
    vi.spyOn(relay, 'removeMember').mockResolvedValueOnce(result);
    fireEvent.click(within(row(name)).getByRole('button', { name: '外す' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '外す' }));
  }

  test('Aの失敗が残ったままBを外しても、Aの通知と［もう一度試す］は消えない', async () => {
    setup('me@example.com', two);
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 0, failed: 2 });
    await removeRow('一般', without(two, 'mem@example.com'));
    await screen.findByText('一般さん: 2件の予定から外せませんでした');
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 1, failed: 0 });
    await removeRow('二人目', without(without(two, 'mem@example.com'), 'b@example.com'));
    await waitFor(() => expect(removeFromUpcomingEvents).toHaveBeenCalledTimes(2));
    expect(screen.getByText('一般さん: 2件の予定から外せませんでした')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'もう一度試す' })).toBeTruthy();
  });

  test('2人とも失敗すると通知が2つ。Aだけ再試行するとAの通知だけ消える', async () => {
    setup('me@example.com', two);
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 0, failed: 2 }).mockResolvedValueOnce({ updated: 0, failed: 1 });
    await removeRow('一般', without(two, 'mem@example.com'));
    await screen.findByText('一般さん: 2件の予定から外せませんでした');
    await removeRow('二人目', without(without(two, 'mem@example.com'), 'b@example.com'));
    await screen.findByText('二人目さん: 1件の予定から外せませんでした');
    expect(screen.getAllByRole('button', { name: 'もう一度試す' })).toHaveLength(2);
    vi.mocked(removeFromUpcomingEvents).mockClear();
    vi.mocked(removeFromUpcomingEvents).mockResolvedValueOnce({ updated: 2, failed: 0 });
    fireEvent.click(within(screen.getByText(/一般さん: /).closest('p') as HTMLElement).getByRole('button', { name: 'もう一度試す' }));
    await waitFor(() => expect(screen.queryByText(/一般さん: /)).toBeNull());
    expect(removeFromUpcomingEvents).toHaveBeenCalledTimes(1);
    expect(vi.mocked(removeFromUpcomingEvents).mock.calls[0][2]).toBe('mem@example.com');
    expect(screen.getByText('二人目さん: 1件の予定から外せませんでした')).toBeTruthy();
  });

  test('purge が一般エラーなら、件数なしの通知と［もう一度試す］', async () => {
    setup('me@example.com', two);
    vi.mocked(removeFromUpcomingEvents).mockRejectedValueOnce(new Error('net'));
    await removeRow('一般', without(two, 'mem@example.com'));
    expect(await screen.findByText('一般さん: 外せなかった予定があります')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'もう一度試す' })).toBeTruthy();
  });

  test('purge が認証切れなら onAuthExpired を呼び、件数なしの通知と［もう一度試す］も残る', async () => {
    const { onAuthExpired } = setup('me@example.com', two);
    vi.mocked(removeFromUpcomingEvents).mockRejectedValueOnce(new AuthExpiredError());
    await removeRow('一般', without(two, 'mem@example.com'));
    await waitFor(() => expect(onAuthExpired).toHaveBeenCalled());
    expect(await screen.findByText('一般さん: 外せなかった予定があります')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'もう一度試す' })).toBeTruthy();
  });
});

describe('AclStatus', () => {
  test('失敗すると文言と［もう一度反映する］。押すと runAclSync を再実行', async () => {
    setup();
    setAclSyncState({ status: 'failed', failed: ['x@example.com'] });
    expect(await screen.findByText(/Google の共有設定への反映に失敗しました/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度反映する' }));
    expect(runAclSync).toHaveBeenCalledWith(config, 'me@example.com');
  });

  test('反映中・反映待ち。idle/ok では何も出ない', async () => {
    setup('adm@example.com');
    setAclSyncState({ status: 'running', failed: [] });
    expect(await screen.findByText('Google の共有設定に反映しています…')).toBeTruthy();
    setAclSyncState({ status: 'pending', failed: [] });
    expect(await screen.findByText('Google への反映待ち（オーナーが次に開いたときに反映）')).toBeTruthy();
    setAclSyncState({ status: 'ok', failed: [] });
    await waitFor(() => expect(screen.queryByText(/反映/)).toBeNull());
  });

  test('反映待ちには、Google から直接なら変更・削除できる場合がある旨が添えられる', async () => {
    setup('adm@example.com');
    setAclSyncState({ status: 'pending', failed: [] });
    expect(await screen.findByText('それまでは、Google カレンダーから直接なら予定を変更・削除できる場合があります')).toBeTruthy();
  });

  test('失敗した対象のメールを出す（名前が分かれば名前も）', async () => {
    setup();
    setAclSyncState({ status: 'failed', failed: ['adm@example.com', 'x@example.com'] });
    expect(await screen.findByText(/対象: 管理 \(adm@example\.com\), x@example\.com/)).toBeTruthy();
  });

  test('控えの設定のあいだは［もう一度反映する］を押せない', async () => {
    setup();
    setFromCache(true);
    setAclSyncState({ status: 'failed', failed: ['x@example.com'] });
    const b = (await screen.findByRole('button', { name: 'もう一度反映する' })) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    fireEvent.click(b);
    expect(runAclSync).not.toHaveBeenCalled();
    setFromCache(false);
    await waitFor(() => expect((screen.getByRole('button', { name: 'もう一度反映する' }) as HTMLButtonElement).disabled).toBe(false));
  });

  test('メンバーには出ない', () => {
    setup('mem@example.com');
    setAclSyncState({ status: 'failed', failed: [] });
    expect(screen.queryByText('Google の共有設定への反映に失敗しました')).toBeNull();
  });
});
