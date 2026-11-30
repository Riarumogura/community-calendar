import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import type { CommunityConfig } from '@community-calendar/shared';
import type { Session } from '../../google/auth';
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

function setup() {
  const api = {
    listOwnedCalendars: vi.fn(async () => [
      { id: 'work-id', summary: '仕事', primary: false },
      { id: 'me@example.com', summary: 'me@example.com', primary: true },
      { id: 'hobby-id', summary: '趣味', primary: false },
    ]),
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
  render(() => (
    <Join session={session} config={config} api={api} relay={relay} onShared={onShared} onFinish={onFinish} />
  ));
  return { api, relay, onShared, onFinish, updated };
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
  ]);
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
      '全体の予定の招待を自分の Google カレンダーに自動で入れるには、どちらかをしてください。①最初に届いた招待メールで、この送信者からの招待を自動で追加するボタンを押す（次からは自動で入ります）②Google カレンダーの「設定」→「予定の設定」→「招待を自分のカレンダーに追加」を「全員から」にする',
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
