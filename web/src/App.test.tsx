import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { TZDate } from '@date-fns/tz';
import type { CommunityConfig } from '@community-calendar/shared';
import type { Session } from './google/auth';
import { AuthExpiredError } from './google/calendar';
import { RelayUnreachableError } from './relay/client';
import { auth, calendarApi, clearSession, decideRoute, relay, setConfig, setForceAccountSelect, setFromCache } from './state/session';
import { runAclSync } from './state/aclSync';
import App from './App';

vi.mock('./state/aclSync', () => ({ runAclSync: vi.fn(async () => {}), resetAclSync: vi.fn(), aclSyncState: () => ({ status: 'idle', failed: [] }) }));

const me: Session = {
  accessToken: 'tok',
  expiresAt: Date.now() + 3_600_000,
  email: 'me@example.com',
  name: '自分',
};

function makeConfig(myCalendarIds: string[], email = 'Me@Example.com'): CommunityConfig {
  return {
    name: 'テスト会',
    ownerEmail: 'me@example.com',
    communityCalendarId: 'group-1',
    groupColor: '#e5484d',
    createdAt: '2026-11-30T00:00:00.000Z',
    members: [
      { email, name: 'me', color: '#4f7cff', calendarIds: myCalendarIds },
      { email: 'b@example.com', name: 'b', color: '#2fb67c', calendarIds: ['b@example.com'] },
    ],
  };
}

test('decideRoute: 未ログイン → signin／none → create（作成者だけが 404 を受け取る）／forbidden → notMember／本人の calendarIds が空 → join／それ以外 → home', () => {
  expect(decideRoute(null, null)).toBe('signin');
  expect(decideRoute(null, { status: 'ok', config: makeConfig(['x']) })).toBe('signin');
  expect(decideRoute(me, null)).toBe('signin');
  expect(decideRoute(me, { status: 'none' })).toBe('create');
  expect(decideRoute(me, { status: 'forbidden' })).toBe('notMember');
  expect(decideRoute(me, { status: 'ok', config: makeConfig([], 'other@example.com') })).toBe('notMember');
  expect(decideRoute(me, { status: 'ok', config: makeConfig([]) })).toBe('join');
  expect(decideRoute(me, { status: 'ok', config: makeConfig(['me@example.com']) })).toBe('home');
});

describe('App', () => {
  beforeEach(() => {
    clearSession();
    setForceAccountSelect(false);
    localStorage.clear();
    window.location.hash = '';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); // ルーターが画面遷移で呼ぶ（jsdom には無い）
    vi.spyOn(calendarApi, 'listEvents').mockResolvedValue([]);
    vi.spyOn(auth, 'signIn').mockResolvedValue(me);
    vi.spyOn(auth, 'signOut').mockImplementation(() => {});
    vi.spyOn(calendarApi, 'listAcl').mockResolvedValue([]);
    vi.spyOn(calendarApi, 'insertAcl').mockResolvedValue();
    vi.spyOn(calendarApi, 'listOwnedCalendars').mockResolvedValue([
      { id: 'me@example.com', summary: 'me@example.com', primary: true },
    ]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  async function signInWith(getConfig: () => Promise<unknown>) {
    vi.spyOn(relay, 'getConfig').mockImplementation(getConfig as typeof relay.getConfig);
    render(() => <App />);
    expect(screen.getByText('コミュニティカレンダー')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Googleで続ける' }));
  }

  test('ログイン後、設定が無ければ作成画面', async () => {
    await signInWith(async () => ({ status: 'none' }));
    expect(await screen.findByRole('button', { name: '作成する' })).toBeTruthy();
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  test('作成: 共有カレンダーを作り、メンバーに writer で共有し、設定を保存。失敗後のやり直しで2つ目を作らない', async () => {
    let configCalls = 0;
    await signInWith(async () => {
      configCalls += 1;
      return configCalls === 1 ? { status: 'none' } : { status: 'ok', config: makeConfig([]) };
    });
    const createCalendar = vi.spyOn(calendarApi, 'createCalendar').mockResolvedValue({ id: 'group-new' });
    const putConfig = vi
      .spyOn(relay, 'putConfig')
      .mockRejectedValueOnce(new Error('PUT /config failed: 400'))
      .mockResolvedValue();

    await screen.findByRole('button', { name: '作成する' });
    expect((screen.getByLabelText(/メンバー1/) as HTMLInputElement).value).toBe('me@example.com');
    fireEvent.input(screen.getByLabelText('コミュニティ名'), { target: { value: '  テスト会  ' } });
    fireEvent.input(screen.getByLabelText('メンバー2'), { target: { value: 'B@Example.com' } });
    fireEvent.input(screen.getByLabelText('メンバー4'), { target: { value: 'd@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));

    expect(await screen.findByText(/作成に失敗しました/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('https://app.example.test')).toBeTruthy();

    expect(createCalendar).toHaveBeenCalledTimes(1);
    expect(createCalendar).toHaveBeenCalledWith('テスト会');
    expect(calendarApi.insertAcl).toHaveBeenCalledWith('group-new', 'b@example.com', 'writer');
    expect(calendarApi.insertAcl).toHaveBeenCalledWith('group-new', 'd@example.com', 'writer');
    expect(calendarApi.insertAcl).not.toHaveBeenCalledWith('group-new', 'me@example.com', expect.anything());
    expect(putConfig).toHaveBeenCalledTimes(2);
    expect(putConfig).toHaveBeenLastCalledWith({
      name: 'テスト会',
      ownerEmail: 'me@example.com',
      communityCalendarId: 'group-new',
      groupColor: '#e5484d',
      members: [
        { email: 'me@example.com', name: 'me', color: '#4f7cff', calendarIds: [] },
        { email: 'b@example.com', name: 'b', color: '#2fb67c', calendarIds: [] },
        { email: 'd@example.com', name: 'd', color: '#f2994a', calendarIds: [] },
      ],
      createdAt: expect.any(String),
    });
    expect(
      screen.getByText(
        'Discord への投稿を使うには、オーナーが中継サーバー（VM）の設定ファイルに Discord の Webhook URL を書いてください（この画面からは入れません）',
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '続けて自分のカレンダーを選ぶ' }));
    expect(await screen.findByRole('button', { name: '共有する' })).toBeTruthy();
  });

  test('作成: 自分と同じアドレスや他のメンバーが居ない入力は受け付けない', async () => {
    await signInWith(async () => ({ status: 'none' }));
    const createCalendar = vi.spyOn(calendarApi, 'createCalendar');
    await screen.findByRole('button', { name: '作成する' });
    fireEvent.input(screen.getByLabelText('コミュニティ名'), { target: { value: 'テスト会' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText('自分以外のメンバーを1人以上入力してください')).toBeTruthy();
    fireEvent.input(screen.getByLabelText('メンバー2'), { target: { value: 'ME@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: '作成する' }));
    expect(await screen.findByText(/同じメールアドレスが重複しています/)).toBeTruthy();
    expect(createCalendar).not.toHaveBeenCalled();
  });

  test('ログイン後、メンバーでなければ登録されていない旨を表示', async () => {
    await signInWith(async () => ({ status: 'forbidden' }));
    expect(await screen.findByText('このコミュニティのメンバーとして登録されていません')).toBeTruthy();
    expect(screen.getByText(/me@example\.com/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '別のアカウントでログイン' }));
    expect(await screen.findByRole('button', { name: 'Googleで続ける' })).toBeTruthy();
    expect(auth.signOut).toHaveBeenCalled();
    expect(auth.signIn).toHaveBeenNthCalledWith(1);

    // ［別のアカウントでログイン］の後の1回だけ、アカウントを選ばせる
    fireEvent.click(screen.getByRole('button', { name: 'Googleで続ける' }));
    expect(await screen.findByText('このコミュニティのメンバーとして登録されていません')).toBeTruthy();
    expect(auth.signIn).toHaveBeenNthCalledWith(2, { selectAccount: true });
  });

  test('［別のアカウント］を押していなければアカウント選択を強制しない（トークン切れからの再ログイン）', async () => {
    await signInWith(async () => {
      throw new AuthExpiredError('GET /config failed: 401');
    });
    await screen.findByText('ログインの有効期限が切れました。もう一度ログインしてください');
    fireEvent.click(screen.getByRole('button', { name: 'Googleで続ける' }));
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(2));
    expect(auth.signIn).toHaveBeenNthCalledWith(2);
  });

  test('localStorage を参照すると例外になる端末（Cookie 無効の Safari など）でも、ログインして月表示まで進める', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    const now = new TZDate(Date.now(), 'Asia/Tokyo');
    expect(await screen.findByRole('heading', { name: `${now.getFullYear()}年${now.getMonth() + 1}月` })).toBeTruthy();
  });

  test('ログイン後、自分のカレンダーが未設定なら参加画面', async () => {
    await signInWith(async () => ({ status: 'ok', config: makeConfig([]) }));
    expect(await screen.findByRole('button', { name: '共有する' })).toBeTruthy();
  });

  test('home に着いたら月表示（今の JST の月）を出し、裏で ensureSharing（自分のカレンダーの ACL を確認）', async () => {
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    const now = new TZDate(Date.now(), 'Asia/Tokyo');
    const m = now.getMonth() + 1;
    expect(await screen.findByRole('heading', { name: `${now.getFullYear()}年${m}月` })).toBeTruthy();
    expect(await screen.findByRole('heading', { name: `${m}月の全体の予定（0件）` })).toBeTruthy();
    expect(screen.getByRole('list', { name: '色の凡例' }).textContent).toBe('meb全体の予定');
    expect(calendarApi.listEvents).toHaveBeenCalledWith('group-1', expect.any(Date), expect.any(Date));
    expect(calendarApi.listEvents).toHaveBeenCalledWith('me@example.com', expect.any(Date), expect.any(Date));
    expect(calendarApi.listEvents).toHaveBeenCalledWith('b@example.com', expect.any(Date), expect.any(Date));
    await waitFor(() => expect(calendarApi.insertAcl).toHaveBeenCalledWith('me@example.com', 'b@example.com', 'reader'));
    expect(calendarApi.listAcl).toHaveBeenCalledWith('me@example.com');
  });

  test('home に着いたらオーナーは runAclSync を1回だけ呼ぶ', async () => {
    vi.mocked(runAclSync).mockClear();
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    await screen.findByRole('list', { name: '色の凡例' });
    await waitFor(() => expect(runAclSync).toHaveBeenCalledTimes(1));
    expect(vi.mocked(runAclSync).mock.calls[0][1]).toBe('me@example.com');
  });

  test('控え（fromCache）の設定では runAclSync を呼ばず、新しい設定に替わったら1回だけ呼ぶ', async () => {
    vi.mocked(runAclSync).mockClear();
    localStorage.setItem('cc.config.v1', JSON.stringify(makeConfig(['me@example.com'])));
    await signInWith(async () => {
      throw new RelayUnreachableError('relay unreachable');
    });
    await screen.findByText('中継サーバーにつながらないため、保存してある設定で表示しています');
    await screen.findByRole('list', { name: '色の凡例' });
    expect(runAclSync).not.toHaveBeenCalled();
    setConfig(makeConfig(['me@example.com']));
    setFromCache(false);
    await waitFor(() => expect(runAclSync).toHaveBeenCalledTimes(1));
    setConfig(makeConfig(['me@example.com']));
    await new Promise((r) => setTimeout(r, 20));
    expect(runAclSync).toHaveBeenCalledTimes(1);
  });

  test('外された人に reader で共有していれば、月表示の上に確認を出す。控えの設定のときは調べない', async () => {
    const withRemoved = () => ({
      ...makeConfig(['me@example.com']),
      removedMembers: [{ email: 'gone@example.com', removedAt: '2026-11-01T00:00:00.000Z' }],
    });
    vi.mocked(calendarApi.listAcl).mockResolvedValue([
      { id: 'g', role: 'reader', scope: { type: 'user', value: 'gone@example.com' } },
    ] as never);
    localStorage.setItem('cc.config.v1', JSON.stringify(withRemoved()));
    await signInWith(async () => {
      throw new RelayUnreachableError('relay unreachable');
    });
    await screen.findByRole('list', { name: '色の凡例' });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: '外す' })).toBeNull();
    setConfig(withRemoved());
    setFromCache(false);
    expect(await screen.findByText(/gone@example.com さんがコミュニティから外れました/)).toBeTruthy();
  });

  test('トークン切れ（AuthExpiredError）ならログイン画面に戻して再ログインを促す', async () => {
    await signInWith(async () => {
      throw new AuthExpiredError('GET /config failed: 401');
    });
    expect(await screen.findByText('ログインの有効期限が切れました。もう一度ログインしてください')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Googleで続ける' })).toBeTruthy();
  });

  test('中継に届かず控えも無ければエラー表示、［もう一度試す］で読み直す', async () => {
    let calls = 0;
    await signInWith(async () => {
      calls += 1;
      if (calls === 1) throw new RelayUnreachableError('relay unreachable');
      return { status: 'forbidden' };
    });
    expect(await screen.findByText('中継サーバーにつながりません。時間をおいてもう一度お試しください')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'もう一度試す' }));
    expect(await screen.findByText('このコミュニティのメンバーとして登録されていません')).toBeTruthy();
  });

  test('429 などその他のエラーもエラー表示', async () => {
    await signInWith(async () => {
      throw new Error('GET /config failed: 429');
    });
    expect(await screen.findByText('中継サーバーにつながりません。時間をおいてもう一度お試しください')).toBeTruthy();
  });

  test('中継に届かず控えがあれば、控えで表示して案内を出す', async () => {
    localStorage.setItem('cc.config.v1', JSON.stringify(makeConfig(['me@example.com'])));
    await signInWith(async () => {
      throw new RelayUnreachableError('relay unreachable');
    });
    expect(await screen.findByText('中継サーバーにつながらないため、保存してある設定で表示しています')).toBeTruthy();
    expect(await screen.findByText(/月の全体の予定（0件）/)).toBeTruthy();
  });

  test('月表示の読み込みでトークン切れならログイン画面に戻して再ログインを促す', async () => {
    vi.mocked(calendarApi.listEvents).mockRejectedValue(new AuthExpiredError('Calendar API 401'));
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    expect(await screen.findByText('ログインの有効期限が切れました。もう一度ログインしてください')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Googleで続ける' })).toBeTruthy();
  });

  test('日付を押すと日の詳細へ、［戻る］で月表示', async () => {
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    const now = new TZDate(Date.now(), 'Asia/Tokyo');
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${now.getMonth() + 1}月15日`) }));
    expect(await screen.findByRole('heading', { name: /^\d{1,2}月15日\(.\)$/ })).toBeTruthy();
    expect(window.location.hash).toMatch(/^#\/day\/\d{4}-\d{2}-15$/);
    fireEvent.click(screen.getByRole('button', { name: '戻る' }));
    expect(await screen.findByRole('heading', { name: /月の全体の予定/ })).toBeTruthy();
  });

  test('/event/new は新規作成画面（id が new の編集画面ではない）。?date= の日、19:00–21:00、自分だけ参加。作成すると月表示に戻る', async () => {
    window.location.hash = '#/event/new?date=2030-12-12';
    const getEvent = vi.spyOn(calendarApi, 'getEvent');
    const insert = vi
      .spyOn(calendarApi, 'insertGroupEvent')
      .mockResolvedValue({ id: 'n1', iCalUID: 'n1@google.com', etag: '"1"', start: {}, end: {} });
    const notify = vi.spyOn(relay, 'notify').mockResolvedValue(false);
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));

    expect(await screen.findByRole('heading', { name: '予定を作る' })).toBeTruthy();
    expect(getEvent).not.toHaveBeenCalled();
    expect((screen.getByLabelText('開始日') as HTMLInputElement).value).toBe('2030-12-12');
    expect((screen.getByLabelText('開始時刻') as HTMLInputElement).value).toBe('19:00');
    expect((screen.getByLabelText('終了時刻') as HTMLInputElement).value).toBe('21:00');
    expect((screen.getByLabelText('タイトル') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox', { name: 'me' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'b' }) as HTMLInputElement).checked).toBe(false);

    fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'b' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Discord のチャンネルにもお知らせする' })); // Discord は初期値オフ
    fireEvent.click(screen.getByRole('button', { name: '作成する' })); // メールは初期値オフ

    expect(await screen.findByText('Discord への投稿に失敗しました')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: /月の全体の予定/ })).toBeTruthy();
    expect(insert).toHaveBeenCalledWith('group-1', {
      title: 'ボドゲ会',
      start: new Date('2030-12-12T19:00:00+09:00'),
      end: new Date('2030-12-12T21:00:00+09:00'),
      attendeeEmails: ['me@example.com', 'b@example.com'],
      updatedBy: 'me@example.com',
    }, false);
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ kind: 'created' }));
  });

  test('/event/:id は編集画面', async () => {
    window.location.hash = '#/event/ev1';
    vi.spyOn(calendarApi, 'getEvent').mockRejectedValue(new Error('Calendar API 404: Not Found'));
    await signInWith(async () => ({ status: 'ok', config: makeConfig(['me@example.com']) }));
    expect(await screen.findByText('この予定は見つかりません（削除された可能性があります）')).toBeTruthy();
    expect(calendarApi.getEvent).toHaveBeenCalledWith('group-1', 'ev1');
  });

  test('ログインでスコープが足りなければ案内を出す', async () => {
    vi.mocked(auth.signIn).mockRejectedValue(new Error('scopes_not_granted'));
    await signInWith(async () => ({ status: 'none' }));
    expect(
      await screen.findByText(
        'カレンダーへのアクセスがすべて許可されていません。もう一度［Googleで続ける］を押し、「すべて選択」にチェックしてください',
      ),
    ).toBeTruthy();
  });
});
