export type Session = {
  accessToken: string;
  expiresAt: number;
  email: string;
  name: string;
  pictureUrl?: string;
};

export const GOOGLE_SCOPES =
  'openid email profile https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.acls https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.calendarlist.readonly';

export type TokenResponse = {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
};

/** `google.accounts.oauth2` の形だけ。 */
export type GisLike = {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (resp: TokenResponse) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }): { requestAccessToken(overrides?: Record<string, unknown>): void };
};

const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const EXPIRY_MARGIN_MS = 60_000;

export function createAuth(deps: {
  clientId: string;
  scopes: string;
  gis: GisLike;
  fetch: typeof fetch;
  now: () => number;
}) {
  let session: Session | null = null;

  /** selectAccount: 別のアカウントに切り替えるため、Google にアカウントを選ばせる */
  function signIn(opts: { selectAccount?: boolean } = {}): Promise<Session> {
    return new Promise<TokenResponse>((resolve, reject) => {
      const client = deps.gis.initTokenClient({
        client_id: deps.clientId,
        scope: deps.scopes,
        callback: (resp) => {
          if (resp.error) reject(new Error(resp.error_description || resp.error));
          else resolve(resp);
        },
        error_callback: (err) => reject(new Error(err.type ?? err.message ?? 'sign_in_failed')),
      });
      if (opts.selectAccount) client.requestAccessToken({ prompt: 'select_account' });
      else client.requestAccessToken();
    }).then(async (resp) => {
      const granted = new Set((resp.scope ?? '').split(/\s+/).filter(Boolean));
      // openid/email/profile は Google が userinfo.* に展開して返すことがあるため照合しない
      const requested = deps.scopes
        .split(/\s+/)
        .filter((s) => s.startsWith('https://www.googleapis.com/auth/calendar'));
      if (!resp.access_token || requested.some((s) => !granted.has(s))) {
        throw new Error('scopes_not_granted');
      }
      const res = await deps.fetch(USERINFO_URL, {
        headers: { Authorization: `Bearer ${resp.access_token}` },
      });
      if (!res.ok) throw new Error(`userinfo failed: ${res.status}`);
      const info = (await res.json()) as { email: string; name?: string; picture?: string };
      session = {
        accessToken: resp.access_token,
        expiresAt: deps.now() + Number(resp.expires_in ?? 0) * 1000,
        email: info.email,
        name: info.name ?? info.email,
        pictureUrl: info.picture,
      };
      return session;
    });
  }

  function current(): Session | null {
    if (!session) return null;
    return deps.now() >= session.expiresAt - EXPIRY_MARGIN_MS ? null : session;
  }

  function signOut(): void {
    session = null;
  }

  return { signIn, current, signOut };
}
