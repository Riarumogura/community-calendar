import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import type { CommunityConfig } from '@community-calendar/shared';
import { AuthExpiredError } from '../../google/calendar';
import { loadRemovedShare, resetRemovedShare } from '../../state/removedShare';
import { calendarApi, clearSession, setConfig, setSession } from '../../state/session';
import RemovedShareNotices from './RemovedShareNotice';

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
  removedMembers: [
    { email: 'A@Example.com', removedAt: '2026-11-01T00:00:00.000Z' },
    { email: 'b@example.com', removedAt: '2026-11-01T00:00:00.000Z' }, // 再追加済み
  ],
};
const sharedAcl = [{ id: 'x', role: 'reader', scope: { type: 'user', value: 'A@Example.com' } }];
const KEY = 'cc.removedShare.answered';
const onExpired = vi.fn();

async function load() {
  await loadRemovedShare(calendarApi, config, 'Me@Example.com', localStorage);
}

beforeEach(() => {
  localStorage.clear();
  resetRemovedShare();
  onExpired.mockReset();
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
  setConfig(config);
  vi.spyOn(calendarApi, 'listAcl').mockResolvedValue(sharedAcl as never);
  vi.spyOn(calendarApi, 'deleteAcl').mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

const show = () => render(() => <RemovedShareNotices onAuthExpired={onExpired} />);
const msg = 'a@example.com さんがコミュニティから外れました。あなたのカレンダーの共有も外しますか？';

test('外された人に自分のカレンダーを reader で共有していて未回答なら、確認が出る（再追加済みの人は聞かない）', async () => {
  await load();
  show();
  expect(screen.getByText(msg)).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '外す' })).toHaveLength(1);
  expect(calendarApi.listAcl).toHaveBeenCalledWith('me@example.com');
});

test('［外す］で revokeShare を呼び、答えを記録して消える', async () => {
  await load();
  show();
  fireEvent.click(screen.getByRole('button', { name: '外す' }));
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  expect(calendarApi.deleteAcl).toHaveBeenCalledWith('me@example.com', 'A@Example.com');
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ 'me@example.com': ['a@example.com'] });
});

test('［残す］は記録だけで revoke しない', async () => {
  await load();
  show();
  fireEvent.click(screen.getByRole('button', { name: '残す' }));
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  expect(calendarApi.deleteAcl).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ 'me@example.com': ['a@example.com'] });
});

test('答えたメールは次に開いても聞かない。共有していなければ聞かない', async () => {
  localStorage.setItem(KEY, JSON.stringify({ 'me@example.com': ['a@example.com'] }));
  await load();
  show();
  expect(screen.queryByText(msg)).toBeNull();
  resetRemovedShare();
  localStorage.clear();
  vi.mocked(calendarApi.listAcl).mockResolvedValue([]);
  await load();
  expect(screen.queryByText(msg)).toBeNull();
});

test('別アカウントの答えは引き継がない／壊れた保存は未回答として扱う', async () => {
  localStorage.setItem(KEY, JSON.stringify({ 'other@example.com': ['a@example.com'] }));
  await load();
  show();
  expect(screen.getByText(msg)).toBeTruthy();
  resetRemovedShare();
  localStorage.setItem(KEY, '{broken');
  await load();
  expect(screen.getByText(msg)).toBeTruthy();
});

test('［外す］の失敗では通知を残して文言を出す。トークン切れは onAuthExpired', async () => {
  vi.mocked(calendarApi.deleteAcl).mockRejectedValueOnce(new Error('boom'));
  await load();
  show();
  fireEvent.click(screen.getByRole('button', { name: '外す' }));
  await screen.findByText('共有を外せませんでした。もう一度お試しください');
  expect(screen.getByText(msg)).toBeTruthy();
  expect(localStorage.getItem(KEY)).toBeNull();
  vi.mocked(calendarApi.deleteAcl).mockRejectedValueOnce(new AuthExpiredError());
  fireEvent.click(screen.getByRole('button', { name: '外す' }));
  await waitFor(() => expect(onExpired).toHaveBeenCalled());
  expect(screen.getByText(msg)).toBeTruthy();
});

test('listAcl の失敗は警告だけで何も出さない', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(calendarApi.listAcl).mockRejectedValue(new Error('x'));
  await load();
  show();
  expect(screen.queryByRole('button', { name: '外す' })).toBeNull();
  expect(warn).toHaveBeenCalled();
});

const sessionFor = (email: string) =>
  setSession({ accessToken: 'tok', expiresAt: Date.now() + 3_600_000, email, name: email });

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

test('ログアウト中に listAcl が返っても確認は出ない', async () => {
  const d = deferred<never>();
  vi.mocked(calendarApi.listAcl).mockReturnValue(d.promise);
  const p = load();
  show();
  resetRemovedShare();
  d.resolve(sharedAcl as never);
  await p;
  expect(screen.queryByText(msg)).toBeNull();
});

test('Aの調べが途中でログアウトし、候補の無いBが入っても、Aの確認は出ない', async () => {
  const d = deferred<never>();
  vi.mocked(calendarApi.listAcl).mockReturnValue(d.promise);
  const p = load();
  show();
  resetRemovedShare();
  await loadRemovedShare(calendarApi, { ...config, removedMembers: [] }, 'b@example.com', localStorage);
  d.resolve(sharedAcl as never);
  await p;
  expect(screen.queryByText(msg)).toBeNull();
});

test('Aのために調べた確認は、セッションがBに替わったら［外す］で revoke せず消える', async () => {
  await load();
  show();
  sessionFor('b@example.com');
  fireEvent.click(screen.getByRole('button', { name: '外す' }));
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  expect(calendarApi.deleteAcl).not.toHaveBeenCalled();
});

test('現在のメンバー（再追加済み）には reader で共有していても聞かない', async () => {
  vi.mocked(calendarApi.listAcl).mockResolvedValue([
    { id: 'b', role: 'reader', scope: { type: 'user', value: 'b@example.com' } },
  ] as never);
  await load();
  show();
  expect(screen.queryByRole('button', { name: '外す' })).toBeNull();
});

test('確認を出したあとで再追加されたら、［外す］は revoke せず消える', async () => {
  await load();
  show();
  setConfig({
    ...config,
    members: [...config.members, { email: 'a@example.com', name: 'a', color: '#000', calendarIds: ['a@example.com'] }],
  });
  fireEvent.click(screen.getByRole('button', { name: '外す' }));
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  expect(calendarApi.deleteAcl).not.toHaveBeenCalled();
  expect(localStorage.getItem(KEY)).toBeNull();
});

test('注記は出さない（確認の文と［外す］［残す］だけ）', async () => {
  await load();
  show();
  expect(screen.queryByText(/本人が Google カレンダーで共有をやめるまで/)).toBeNull();
});

test('オーナーが removedMembers にいて members にいなくても、聞かない（再確認でも外さない）', async () => {
  const cfg: CommunityConfig = {
    ...config,
    ownerEmail: 'Own@Example.com',
    removedMembers: [{ email: 'own@example.com', removedAt: '2026-11-01T00:00:00.000Z' }],
  };
  vi.mocked(calendarApi.listAcl).mockResolvedValue([{ id: 'x', role: 'reader', scope: { type: 'user', value: 'own@example.com' } }] as never);
  await loadRemovedShare(calendarApi, cfg, 'me@example.com', localStorage);
  show();
  expect(screen.queryByRole('button', { name: '外す' })).toBeNull();
  expect(calendarApi.listAcl).not.toHaveBeenCalled();
});
