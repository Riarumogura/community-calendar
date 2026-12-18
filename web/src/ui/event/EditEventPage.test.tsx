import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createMemoryHistory, MemoryRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import type { GApiEvent } from '../../domain/normalize';
import { AuthExpiredError, ConflictError } from '../../google/calendar';
import { flash, setFlash } from '../../state/flash';
import { resetMonth } from '../../state/monthData';
import { auth, calendarApi, clearSession, relay, session, setConfig, setSession } from '../../state/session';
import EditEventPage from './EditEventPage';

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
    { email: 'b@example.com', name: 'B', color: '#f2994a', calendarIds: ['b@example.com'] },
    { email: 'c@example.com', name: 'C', color: '#c45ad8', calendarIds: ['c@example.com'] },
  ],
};

const kaidashi = (extra: Partial<GApiEvent> = {}): GApiEvent => ({
  id: 'ev1',
  iCalUID: 'ev1@google.com',
  etag: '"etag-1"',
  summary: '忘年会の買い出し',
  start: { dateTime: '2030-12-26T13:00:00+09:00' },
  end: { dateTime: '2030-12-26T17:00:00+09:00' },
  attendees: [
    { email: 'a@example.com', responseStatus: 'accepted' },
    { email: 'c@example.com', responseStatus: 'accepted' },
  ],
  creator: { email: 'a@example.com' },
  updated: '2030-12-10T12:04:00.000Z',
  extendedProperties: { shared: { ccUpdatedBy: 'a@example.com' } },
  ...extra,
});

const ended: GApiEvent = kaidashi({
  id: 'old',
  summary: 'ボドゲ会',
  start: { dateTime: '2020-12-12T19:00:00+09:00' },
  end: { dateTime: '2020-12-12T23:00:00+09:00' },
});

function setup(id = 'ev1', events: Record<string, GApiEvent> = { ev1: kaidashi(), old: ended }) {
  vi.spyOn(calendarApi, 'getEvent').mockImplementation(async (_cal, eventId) => {
    const e = events[eventId];
    if (!e) throw new Error('Calendar API 404: Not Found');
    return e;
  });
  vi.spyOn(calendarApi, 'listEvents').mockImplementation(async (cal) =>
    cal === 'b@example.com'
      ? [
          {
            id: 'work',
            iCalUID: 'work@google.com',
            etag: '"1"',
            summary: '仕事',
            start: { dateTime: '2030-12-26T12:00:00+09:00' },
            end: { dateTime: '2030-12-26T15:00:00+09:00' },
          },
        ]
      : [],
  );
  const patch = vi.spyOn(calendarApi, 'patchGroupEvent').mockResolvedValue(kaidashi({ etag: '"etag-2"' }));
  const del = vi.spyOn(calendarApi, 'deleteGroupEvent').mockResolvedValue();
  const notify = vi.spyOn(relay, 'notify').mockResolvedValue(true);
  const history = createMemoryHistory();
  history.set({ value: `/event/${id}` });
  render(() => (
    <MemoryRouter history={history}>
      <Route path="/event/:id" component={EditEventPage} />
      <Route path="/" component={() => <p>月表示</p>} />
    </MemoryRouter>
  ));
  return { history, patch, del, notify };
}

const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
const rowOf = (name: string) => box(name).closest('.ev-member') as HTMLElement;
const EMAIL_LABEL = '参加者に Google からメールでも知らせる';
const DISCORD_LABEL = 'Discord のチャンネルにもお知らせする';
const inDialog = (name: string) => within(screen.getByRole('dialog')).getByRole('checkbox', { name }) as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: '変更を保存' }) as HTMLButtonElement;

async function editTimesAndMembers() {
  await screen.findByDisplayValue('忘年会の買い出し');
  fireEvent.input(screen.getByLabelText('開始時刻'), { target: { value: '14:00' } });
  fireEvent.input(screen.getByLabelText('終了時刻'), { target: { value: '18:00' } });
  fireEvent.click(box('自分'));
  fireEvent.click(box('C'));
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

describe('EditEventPage', () => {
  test('EditEventPage: 変えた項目が黄色で「変更前: …」、参加者に「追加」「外す」の札', async () => {
    setup();
    await screen.findByDisplayValue('忘年会の買い出し');
    expect(screen.getByText('全体の予定')).toBeTruthy();
    expect(screen.getByText('作成: A')).toBeTruthy();
    expect(screen.getByText('最終更新: A 12/10 21:04')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    expect(screen.queryByText(/^変更前/)).toBeNull();

    await editTimesAndMembers();
    expect(screen.getByLabelText('開始時刻').classList.contains('is-changed')).toBe(true);
    expect(screen.getByLabelText('終了時刻').classList.contains('is-changed')).toBe(true);
    expect(screen.getByLabelText('タイトル').classList.contains('is-changed')).toBe(false);
    expect(screen.getByText('変更前: 13:00–17:00')).toBeTruthy();
    expect(within(rowOf('自分')).getByText('追加')).toBeTruthy();
    expect(within(rowOf('C')).getByText('外す')).toBeTruthy();
    expect(within(rowOf('A')).queryByText(/追加|外す/)).toBeNull();
    // 外している B でも、その時間に予定があれば分かるようにする
    expect(await within(rowOf('B')).findByText('この時間に予定あり')).toBeTruthy();
    expect(saveButton().disabled).toBe(false);

    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: '買い出し' } });
    expect(screen.getByLabelText('タイトル').classList.contains('is-changed')).toBe(true);
    expect(screen.getByText('変更前: 忘年会の買い出し')).toBeTruthy();
  });

  test('EditEventPage: 開始だけ変えたら開始の欄だけに印が付く', async () => {
    setup();
    await screen.findByDisplayValue('忘年会の買い出し');
    fireEvent.input(screen.getByLabelText('開始時刻'), { target: { value: '14:00' } });
    expect(screen.getByLabelText('開始時刻').classList.contains('is-changed')).toBe(true);
    expect(screen.getByLabelText('終了時刻').classList.contains('is-changed')).toBe(false);
    expect(screen.getByText('変更前: 13:00–17:00')).toBeTruthy();
  });

  test('EditEventPage: 終了だけ変えたら終了の欄だけに印が付く', async () => {
    setup();
    await screen.findByDisplayValue('忘年会の買い出し');
    fireEvent.input(screen.getByLabelText('終了時刻'), { target: { value: '18:00' } });
    expect(screen.getByLabelText('開始時刻').classList.contains('is-changed')).toBe(false);
    expect(screen.getByLabelText('終了時刻').classList.contains('is-changed')).toBe(true);
    expect(screen.getByText('変更前: 13:00–17:00')).toBeTruthy();
  });

  test('EditEventPage:［変更を保存］で describeChanges の一覧つき確認 →［保存する］で更新', async () => {
    const { history, patch, notify } = setup();
    notify.mockResolvedValue(false);
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    const dialog = screen.getByRole('dialog');
    const items = within(dialog).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      '時刻 13:00–17:00 → 14:00–18:00（参加者全員のカレンダーで変わります）',
      '自分の Google カレンダーに追加されます',
      'C の Google カレンダーから削除されます',
    ]);
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: '保存する' }));

    // キャンセルでは保存しない
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(patch).not.toHaveBeenCalled();

    fireEvent.click(saveButton());
    fireEvent.click(inDialog(DISCORD_LABEL));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(history.get()).toBe('/');
    expect(patch).toHaveBeenCalledWith('group-1', 'ev1', '"etag-1"', {
      title: '忘年会の買い出し',
      start: new Date('2030-12-26T14:00:00+09:00'),
      end: new Date('2030-12-26T18:00:00+09:00'),
      attendeeEmails: ['a@example.com', 'me@example.com'],
      updatedBy: 'me@example.com',
    }, false);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'updated' }));
    expect(flash()).toBe('Discord への投稿に失敗しました');
  });

  test('EditEventPage: conflict なら「他のメンバーが先に変更しました。最新の内容を読み込みます」と出して読み直す', async () => {
    const events: Record<string, GApiEvent> = { ev1: kaidashi() };
    const { patch, notify } = setup('ev1', events);
    patch.mockRejectedValueOnce(new ConflictError('Calendar API 412'));
    await editTimesAndMembers();
    events.ev1 = kaidashi({ etag: '"etag-9"', summary: '買い出し（場所変更）' });
    fireEvent.click(saveButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('他のメンバーが先に変更しました。最新の内容を読み込みます')).toBeTruthy();
    expect(await screen.findByDisplayValue('買い出し（場所変更）')).toBeTruthy();
    expect((screen.getByLabelText('開始時刻') as HTMLInputElement).value).toBe('13:00');
    expect(box('自分').checked).toBe(false);
    expect(saveButton().disabled).toBe(true);
    expect(notify).not.toHaveBeenCalled();

    // 読み直した版（新しい ETag）で保存する
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: '買い出し' } });
    fireEvent.click(saveButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(patch).toHaveBeenLastCalledWith('group-1', 'ev1', '"etag-9"', expect.objectContaining({ title: '買い出し' }), false);
  });

  test('EditEventPage: 終わった予定は入力できず、削除だけできる', async () => {
    setup('old');
    expect(await screen.findByText('終わった予定は編集できません')).toBeTruthy();
    expect(screen.getByText('ボドゲ会')).toBeTruthy();
    expect(screen.getByText('12/12(土) 19:00–23:00')).toBeTruthy();
    expect(screen.getByText('A・C')).toBeTruthy();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '変更を保存' })).toBeNull();
    expect(screen.getByRole('button', { name: '全員の予定から削除' })).toBeTruthy();
  });

  test('EditEventPage: 削除の確認文言「『ボドゲ会』を全員の予定から削除しますか？ 参加者の Google カレンダーからこの予定が消えます。元に戻せません。」', async () => {
    const { history, del, notify } = setup('old');
    fireEvent.click(await screen.findByRole('button', { name: '全員の予定から削除' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(
        '『ボドゲ会』を全員の予定から削除しますか？ 参加者の Google カレンダーからこの予定が消えます。元に戻せません。',
      ),
    ).toBeTruthy();
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(inDialog(DISCORD_LABEL));
    fireEvent.click(within(dialog).getByRole('button', { name: '削除する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(history.get()).toBe('/');
    expect(del).toHaveBeenCalledWith('group-1', 'old', false);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'deleted' }));
    expect(flash()).toBeNull();
  });

  test('EditEventPage: 保存の確認の注記はチェックの組み合わせで4通り。初期値はどちらもオフ', async () => {
    setup();
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    const dialog = screen.getByRole('dialog');
    expect(inDialog(DISCORD_LABEL).checked).toBe(false);
    expect(inDialog(EMAIL_LABEL).checked).toBe(false);
    expect(within(dialog).getByText('保存します（Discord への投稿もメールもしません）。')).toBeTruthy();
    fireEvent.click(inDialog(DISCORD_LABEL));
    expect(within(dialog).getByText('Discord にお知らせします（メールは送りません）。')).toBeTruthy();
    fireEvent.click(inDialog(EMAIL_LABEL));
    expect(within(dialog).getByText('参加者には Google から変更のメールが届き、Discord にもお知らせします。')).toBeTruthy();
    fireEvent.click(inDialog(DISCORD_LABEL));
    expect(within(dialog).getByText('参加者には Google から変更のメールが届きます（Discord には投稿しません）。')).toBeTruthy();
  });

  test('EditEventPage: チェックなしで保存すると Discord に投稿せず sendEmail=false', async () => {
    const { patch, notify } = setup();
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(patch.mock.calls[0][4]).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect(flash()).toBeNull();
  });

  test('EditEventPage: Discord だけ入れて保存すると notify(updated)、メールは送らない', async () => {
    const { patch, notify } = setup();
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    fireEvent.click(inDialog(DISCORD_LABEL));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(patch.mock.calls[0][4]).toBe(false);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'updated' }));
  });

  test('EditEventPage: 保存の確認で Discord を入れてキャンセル → 開き直すとオフ', async () => {
    setup();
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    fireEvent.click(inDialog(DISCORD_LABEL));
    expect(inDialog(DISCORD_LABEL).checked).toBe(true);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }));
    fireEvent.click(saveButton());
    expect(inDialog(DISCORD_LABEL).checked).toBe(false);
  });

  test('EditEventPage: 削除の確認で Discord はオフ。そのまま削除すると投稿しない', async () => {
    const { del, notify } = setup('old');
    fireEvent.click(await screen.findByRole('button', { name: '全員の予定から削除' }));
    expect(inDialog(DISCORD_LABEL).checked).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '削除する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(del).toHaveBeenCalledWith('group-1', 'old', false);
    expect(notify).not.toHaveBeenCalled();
  });

  test('EditEventPage: 保存の確認でメールだけ入れると sendEmail=true で、Discord には投稿しない', async () => {
    const { patch, notify } = setup();
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox', { name: EMAIL_LABEL }));
    expect(within(dialog).getByText('参加者には Google から変更のメールが届きます（Discord には投稿しません）。')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(patch.mock.calls[0][4]).toBe(true);
    expect(notify).not.toHaveBeenCalled();
  });

  test('EditEventPage: 削除の確認でチェックを入れてキャンセル → 開き直すとオフ。チェックして削除すると sendEmail=true', async () => {
    const { del } = setup('old');
    fireEvent.click(await screen.findByRole('button', { name: '全員の予定から削除' }));
    const check = () => within(screen.getByRole('dialog')).getByRole('checkbox', { name: EMAIL_LABEL }) as HTMLInputElement;
    expect(check().checked).toBe(false);
    fireEvent.click(check());
    expect(check().checked).toBe(true);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'キャンセル' }));
    fireEvent.click(screen.getByRole('button', { name: '全員の予定から削除' }));
    expect(check().checked).toBe(false);
    fireEvent.click(check());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '削除する' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
    expect(del).toHaveBeenCalledWith('group-1', 'old', true);
  });

  test('EditEventPage: 見つからない予定は案内と［戻る］', async () => {
    setup('gone');
    expect(await screen.findByText('この予定は見つかりません（削除された可能性があります）')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(await screen.findByText('月表示')).toBeTruthy();
  });

  test('error:auth のとき「もう一度ログイン」→ 成功後に同じ操作をやり直せる', async () => {
    const { history, patch, notify } = setup();
    patch.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
    const signIn = vi
      .spyOn(auth, 'signIn')
      .mockResolvedValue({ accessToken: 'tok2', expiresAt: Date.now() + 3_600_000, email: 'me@example.com', name: '自分' });
    await editTimesAndMembers();
    fireEvent.click(saveButton());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('checkbox', { name: EMAIL_LABEL }));
    fireEvent.click(inDialog(DISCORD_LABEL));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存する' }));
    expect(await screen.findByText('ログインの有効期限が切れました')).toBeTruthy();
    // 入力は残っている（ログイン画面に移らない）
    expect((screen.getByLabelText('開始時刻') as HTMLInputElement).value).toBe('14:00');
    expect(box('自分').checked).toBe(true);
    expect(history.get()).toBe('/event/ev1');

    fireEvent.click(screen.getByRole('button', { name: 'もう一度ログイン' }));
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('月表示')).toBeTruthy();
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls[1]).toEqual(patch.mock.calls[0]);
    expect(patch.mock.calls[1][4]).toBe(true); // 選んだメールの有無のままやり直す
    await waitFor(() => expect(notify).toHaveBeenCalledTimes(1)); // Discord の選択もそのまま
    expect(session()?.accessToken).toBe('tok2');
  });

  const asMember = (settings: { membersCanCreate: boolean; membersCanEditOthers: boolean }) =>
    setConfig({
      ...config,
      ownerEmail: 'owner@example.com',
      settings,
      members: config.members.map((m) => (m.email === 'me@example.com' ? { ...m, role: 'member' as const } : m)),
    });

  test('EditEventPage: 他人の予定をメンバーが開くと読み取り専用で「この予定を変更する権限がありません」、削除ボタンなし', async () => {
    asMember({ membersCanCreate: true, membersCanEditOthers: false });
    setup();
    expect(await screen.findByText('この予定を変更する権限がありません')).toBeTruthy();
    expect(screen.getByText('忘年会の買い出し')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '変更を保存' })).toBeNull();
    expect(screen.queryByRole('button', { name: '全員の予定から削除' })).toBeNull();
    expect(screen.queryByText('終了')).toBeNull();
    expect(screen.getByRole('button', { name: '戻る' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '予定' })).toBeTruthy();
  });

  test('EditEventPage: membersCanEditOthers=true なら他人の予定も編集できる', async () => {
    asMember({ membersCanCreate: true, membersCanEditOthers: true });
    setup();
    await screen.findByDisplayValue('忘年会の買い出し');
    expect(screen.queryByText('この予定を変更する権限がありません')).toBeNull();
    expect(screen.getByRole('button', { name: '全員の予定から削除' })).toBeTruthy();
  });

  test('EditEventPage: 作成オフのメンバーは自分が作った予定も読み取り専用', async () => {
    asMember({ membersCanCreate: false, membersCanEditOthers: false });
    setup('ev1', { ev1: kaidashi({ creator: { email: 'me@example.com' } }) });
    expect(await screen.findByText('この予定を変更する権限がありません')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '全員の予定から削除' })).toBeNull();
  });
});

describe('EditEventPage: 日付をまたぐ予定', () => {
  const overnight = kaidashi({
    start: { dateTime: '2030-12-31T22:00:00+09:00' },
    end: { dateTime: '2031-01-01T02:00:00+09:00' },
  });

  test('開いてタイトルだけ変えて保存でき、日時は変わらない', async () => {
    const { patch } = setup('ev1', { ev1: overnight });
    await screen.findByDisplayValue('忘年会の買い出し');
    expect((screen.getByLabelText('終了日') as HTMLInputElement).value).toBe('2031-01-01');
    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: '年越し' } });
    fireEvent.click(saveButton());
    fireEvent.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch.mock.calls[0][3]).toMatchObject({
      title: '年越し',
      start: new Date('2030-12-31T22:00:00+09:00'),
      end: new Date('2031-01-01T02:00:00+09:00'),
    });
  });

  test('終了日を変えると、終了日の欄に印が付き、変更前と確認に両方の日付が出る', async () => {
    setup();
    await screen.findByDisplayValue('忘年会の買い出し');
    fireEvent.input(screen.getByLabelText('終了日'), { target: { value: '2030-12-27' } });
    expect(screen.getByLabelText('終了日').classList.contains('is-changed')).toBe(true);
    expect(screen.getByLabelText('開始日').classList.contains('is-changed')).toBe(false);
    expect(screen.getByText('変更前: 12/26(木) 13:00–17:00')).toBeTruthy();
    fireEvent.click(saveButton());
    expect(within(screen.getByRole('dialog')).getByRole('listitem').textContent).toBe(
      '時刻 12/26(木) 13:00–17:00 → 12/26(木) 13:00–12/27(金) 17:00（参加者全員のカレンダーで変わります）',
    );
  });

  test('編集できないときの表示でも、終了に日付を付ける', async () => {
    setup('old', { old: kaidashi({ start: { dateTime: '2020-12-12T22:00:00+09:00' }, end: { dateTime: '2020-12-13T02:00:00+09:00' } }) });
    expect(await screen.findByText('12/12(土) 22:00–12/13(日) 02:00')).toBeTruthy();
  });

  test('Google 側で作った終日の予定は、表示と削除だけ', async () => {
    setup('ev1', { ev1: kaidashi({ start: { date: '2030-12-26' }, end: { date: '2030-12-27' } }) });
    expect(
      await screen.findByText('終日の予定はこのアプリでは編集できません。Google カレンダーで変更してください'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '変更を保存' })).toBeNull();
    expect(screen.getByRole('button', { name: '全員の予定から削除' })).toBeTruthy();
  });
});
