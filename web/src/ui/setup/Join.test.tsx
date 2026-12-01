import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import type { CommunityConfig } from '@community-calendar/shared';
import type { Session } from '../../google/auth';
import { AuthExpiredError } from '../../google/calendar';
import { ensureSharing } from '../../google/sharing';
import Join from './Join';

const log: string[] = [];

vi.mock('../../google/sharing', () => ({
  ensureSharing: vi.fn(async () => {
    log.push('ensureSharing');
    return { added: 3 };
  }),
}));

const session: Session = {
  accessToken: 'tok',
  expiresAt: Date.now() + 3_600_000,
  email: 'me@example.com',
  name: '自分',
  pictureUrl: 'https://example.com/me.png',
};

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: 'me', color: '#4f7cff', calendarIds: [] },
    { email: 'b@example.com', name: 'b', color: '#2fb67c', calendarIds: ['b@example.com'] },
    { email: 'c@example.com', name: 'c', color: '#f2994a', calendarIds: [] },
    { email: 'd@example.com', name: 'd', color: '#c45ad8', calendarIds: [] },
  ],
};

type Owned = { id: string; summary: string; primary: boolean }[];

function setup(
  listOwnedCalendars: () => Promise<Owned> = async () => [
    { id: 'work-id', summary: '仕事', primary: false },
    { id: 'me@example.com', summary: 'me@example.com', primary: true },
    { id: 'hobby-id', summary: '趣味', primary: false },
  ],
) {
  const api = {
    listOwnedCalendars: vi.fn(listOwnedCalendars),
    listAcl: vi.fn(async () => []),
    insertAcl: vi.fn(async () => {}),
  };
  const updated: CommunityConfig = {
    ...config,
    members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, calendarIds: ['x'] } : m)),
  };
  const relay = {
    patchMe: vi.fn(async (_p: { name?: string; calendarIds?: string[]; pictureUrl?: string }) => {
      log.push('patchMe');
      return updated;
    }),
  };
  const onShared = vi.fn();
  const onFinish = vi.fn();
  const onAuthExpired = vi.fn();
  render(() => (
    <Join
      session={session}
      config={config}
      api={api}
      relay={relay}
      onShared={onShared}
      onFinish={onFinish}
      onAuthExpired={onAuthExpired}
    />
  ));
  return { api, relay, onShared, onFinish, onAuthExpired, updated };
}

beforeEach(() => {
  log.length = 0;
  vi.mocked(ensureSharing).mockClear();
});
afterEach(cleanup);

test('Join: 自分が所有するカレンダーが並び、主カレンダーだけ最初からチェック', async () => {
  setup();
  const main = (await screen.findByLabelText(/me@example\.com（メイン）/)) as HTMLInputElement;
  const work = screen.getByLabelText('仕事') as HTMLInputElement;
  const hobby = screen.getByLabelText('趣味') as HTMLInputElement;
  expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  expect(main.checked).toBe(true);
  expect(work.checked).toBe(false);
  expect(hobby.checked).toBe(false);
});

test('Join: 説明文が設計書 §3.3 の文言そのまま', async () => {
  setup();
  expect(
    await screen.findByText(
      '選んだカレンダーの予定を、このコミュニティの他のメンバー3人に共有します。ツールに出るのはタイトルと時刻だけですが、相手の Google カレンダーからは説明・場所・ゲストなどの詳細も見えます。見せたくない予定は Google カレンダーで『非公開』にしてください（『予定あり』とだけ表示されます）',
    ),
  ).toBeTruthy();
});

test('Join:［共有する］で ensureSharing → patchMe({ calendarIds, name, pictureUrl })（name・pictureUrl は Session から）の順に呼ぶ', async () => {
  const { api, relay, onShared, onFinish, updated } = setup();
  fireEvent.click(await screen.findByLabelText('仕事'));
  fireEvent.click(screen.getByRole('button', { name: '共有する' }));

  await screen.findByText(/全体の予定の招待を自分の Google カレンダーに自動で入れるには/);
  expect(log).toEqual(['ensureSharing', 'patchMe']);
  expect(ensureSharing).toHaveBeenCalledWith(api, ['work-id', 'me@example.com'], [
    'b@example.com',
    'c@example.com',
    'd@example.com',
  ], 'me@example.com');
  expect(relay.patchMe).toHaveBeenCalledWith({
    calendarIds: ['work-id', 'me@example.com'],
    name: '自分',
    pictureUrl: 'https://example.com/me.png',
  });
  expect(onShared).toHaveBeenCalledWith(updated);

  fireEvent.click(screen.getByRole('button', { name: '月表示へ' }));
  expect(onFinish).toHaveBeenCalled();
});

test('Join: 完了画面の招待の案内が文言そのまま', async () => {
  setup();
  await screen.findByLabelText(/（メイン）/);
  fireEvent.click(screen.getByRole('button', { name: '共有する' }));
  expect(
    await screen.findByText(
      '全体の予定の招待を自分の Google カレンダーに自動で入れるには、どちらかをしてください。①招待メールが届いたら、この送信者からの招待を自動で追加するボタンを押す（招待メールは、予定を作る人が「参加者に Google からメールでも知らせる」を選んだときだけ届きます。一度押せば次からは自動で入ります）②Google カレンダーの「設定」→「予定の設定」→「招待を自分のカレンダーに追加」を「全員から」にする',
    ),
  ).toBeTruthy();
});

test('Join: カレンダーを1つも選ばないと共有できない', async () => {
  const { relay } = setup();
  fireEvent.click(await screen.findByLabelText(/（メイン）/));
  const button = screen.getByRole('button', { name: '共有する' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(ensureSharing).not.toHaveBeenCalled();
  expect(relay.patchMe).not.toHaveBeenCalled();
});

test('Join: コミュニティ共有カレンダー（作成者が所有）は一覧に出さない', async () => {
  setup(async () => [
    { id: 'me@example.com', summary: 'me@example.com', primary: true },
    { id: 'group-1', summary: 'テスト会', primary: false },
  ]);
  await screen.findByLabelText(/（メイン）/);
  expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  expect(screen.queryByLabelText('テスト会')).toBeNull();
});

test('Join: カレンダー一覧の読み込みに失敗しても落ちずに案内を出す', async () => {
  const { onAuthExpired } = setup(async () => {
    throw new Error('Calendar API 500');
  });
  expect(await screen.findByText('カレンダーの一覧を読み込めませんでした。ページを開き直してください')).toBeTruthy();
  expect((screen.getByRole('button', { name: '共有する' }) as HTMLButtonElement).disabled).toBe(true);
  expect(onAuthExpired).not.toHaveBeenCalled();
});

test('Join: カレンダー一覧の読み込みでトークン切れなら再ログインへ', async () => {
  const { onAuthExpired } = setup(async () => {
    throw new AuthExpiredError('Calendar API 401');
  });
  await vi.waitFor(() => expect(onAuthExpired).toHaveBeenCalledTimes(1));
});
