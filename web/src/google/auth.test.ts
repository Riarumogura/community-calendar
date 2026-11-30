import { describe, expect, test, vi } from 'vitest';
import { createAuth, type GisLike } from './auth';

const CAL = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.acls',
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];
const SCOPES = ['openid', 'email', 'profile', ...CAL].join(' ');

function setup(resp: Record<string, unknown> | 'error', opts: { now?: () => number } = {}) {
  let cfg: Parameters<GisLike['initTokenClient']>[0] | undefined;
  const requests: unknown[][] = [];
  const gis: GisLike = {
    initTokenClient(c) {
      cfg = c;
      return {
        requestAccessToken(...args: unknown[]) {
          requests.push(args);
          if (resp === 'error') c.error_callback?.({ type: 'popup_closed' });
          else c.callback(resp as never);
        },
      };
    },
  };
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({ email: 'me@example.com', name: '私', picture: 'https://example.com/p.png' }),
      { status: 200 },
    );
  });
  const auth = createAuth({
    clientId: 'cid',
    scopes: SCOPES,
    gis,
    fetch: f as unknown as typeof fetch,
    now: opts.now ?? (() => 1_000_000),
  });
  return { auth, calls, getCfg: () => cfg, requests };
}
const ok = { access_token: 'tok', expires_in: 3600, scope: SCOPES };

describe('auth', () => {
  test('auth.signIn: selectAccount を付けたときだけ prompt: select_account でアカウントを選ばせる', async () => {
    const { auth, requests } = setup(ok);
    await auth.signIn();
    await auth.signIn({ selectAccount: true });
    expect(requests).toEqual([[], [{ prompt: 'select_account' }]]);
  });

  test('auth.signIn: GIS のコールバックでトークンを受け取り userinfo の email/name/picture を Session にする', async () => {
    const { auth, calls, getCfg } = setup(ok);
    const s = await auth.signIn();
    expect(s).toEqual({
      accessToken: 'tok',
      expiresAt: 1_000_000 + 3_600_000,
      email: 'me@example.com',
      name: '私',
      pictureUrl: 'https://example.com/p.png',
    });
    expect(getCfg()?.client_id).toBe('cid');
    expect(getCfg()?.scope).toBe(SCOPES);
    expect(calls[0].url).toBe('https://openidconnect.googleapis.com/v1/userinfo');
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(auth.current()).toEqual(s);
  });

  test('signIn はポップアップ失敗・resp.error・スコープ不足で reject', async () => {
    await expect(setup('error').auth.signIn()).rejects.toThrow();
    await expect(setup({ error: 'access_denied' }).auth.signIn()).rejects.toThrow();
    await expect(
      setup({ access_token: 't', expires_in: 1, scope: 'openid email' }).auth.signIn(),
    ).rejects.toThrow('scopes_not_granted');
  });

  test('auth.current: 期限の60秒前を過ぎたら null（編集中の期限切れを画面が検知できる）', async () => {
    let t = 0;
    const { auth } = setup({ ...ok, expires_in: 100 }, { now: () => t });
    expect(auth.current()).toBeNull();
    await auth.signIn();
    t = 39_999;
    expect(auth.current()).not.toBeNull();
    t = 40_000;
    expect(auth.current()).toBeNull();
  });

  test('signIn: scope が userinfo.* に展開されて返っても（email/profile の短縮名なし）Session になる', async () => {
    const scope = [
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
      'openid',
      ...CAL,
    ].join(' ');
    const s = await setup({ ...ok, scope }).auth.signIn();
    expect(s.email).toBe('me@example.com');
  });

  test('signIn: カレンダーのスコープが1つ欠けたら scopes_not_granted', async () => {
    const scope = ['openid', 'email', 'profile', ...CAL.slice(1)].join(' ');
    await expect(setup({ ...ok, scope }).auth.signIn()).rejects.toThrow('scopes_not_granted');
  });

  test('signOut でセッションを消す', async () => {
    const { auth } = setup(ok);
    await auth.signIn();
    auth.signOut();
    expect(auth.current()).toBeNull();
  });
});
