import { normalizeConfig, type CommunityConfig, type CommunitySettings, type NotifyPayload, type Role } from '@community-calendar/shared';
import { AuthExpiredError } from '../google/calendar';

export type ConfigResult =
  | { status: 'ok'; config: CommunityConfig }
  | { status: 'none' } // 設定がまだ無い（呼んだのは作成者）
  | { status: 'forbidden' };

/** 中継に届かない（通信失敗または 5xx） */
export class RelayUnreachableError extends Error {}

/** 中継が返した 4xx（401 以外）。code は本文の {error} */
export class RelayError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

export function createRelayClient(baseUrl: string, getToken: () => string, fetchImpl?: typeof fetch) {
  const base = baseUrl.replace(/\/+$/, '');
  const doFetch: typeof fetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  async function call(path: string, method: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Authorization: `Bearer ${getToken()}` };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    try {
      return await doFetch(`${base}${path}`, init);
    } catch (e) {
      throw new RelayUnreachableError(`relay unreachable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function fail(res: Response, what: string): Promise<never> {
    const msg = `${what} failed: ${res.status}`;
    if (res.status === 401) throw new AuthExpiredError(msg);
    if (res.status >= 500) throw new RelayUnreachableError(msg);
    let code: string | undefined;
    try {
      const b = (await res.json()) as { error?: unknown };
      if (typeof b?.error === 'string') code = b.error;
    } catch {
      // 本文なし
    }
    throw new RelayError(msg, res.status, code);
  }

  async function configCall(path: string, method: string, what: string, body?: unknown): Promise<CommunityConfig> {
    const res = await call(path, method, body);
    if (!res.ok) await fail(res, what);
    return normalizeConfig((await res.json()) as CommunityConfig);
  }
  const memberPath = (email: string) => `/config/members/${encodeURIComponent(email)}`;

  return {
    async getConfig(): Promise<ConfigResult> {
      const res = await call('/config', 'GET');
      if (res.status === 404) return { status: 'none' };
      if (res.status === 403) return { status: 'forbidden' };
      if (!res.ok) await fail(res, 'GET /config');
      return { status: 'ok', config: normalizeConfig((await res.json()) as CommunityConfig) };
    },
    async putConfig(c: CommunityConfig): Promise<void> {
      const res = await call('/config', 'PUT', c);
      if (!res.ok) await fail(res, 'PUT /config');
    },
    patchMe(p: { name?: string; calendarIds?: string[]; pictureUrl?: string }): Promise<CommunityConfig> {
      return configCall('/config/members/me', 'PATCH', 'PATCH /config/members/me', p);
    },
    patchSettings(p: Partial<CommunitySettings>): Promise<CommunityConfig> {
      return configCall('/config/settings', 'PATCH', 'PATCH /config/settings', p);
    },
    addMember(email: string, role: Role): Promise<CommunityConfig> {
      return configCall('/config/members', 'POST', 'POST /config/members', { email, role });
    },
    setRole(email: string, role: Role): Promise<CommunityConfig> {
      return configCall(memberPath(email), 'PATCH', 'PATCH /config/members/:email', { role });
    },
    removeMember(email: string): Promise<CommunityConfig> {
      return configCall(memberPath(email), 'DELETE', 'DELETE /config/members/:email');
    },
    /** 失敗しても例外にせず false（Discord 投稿の失敗で予定操作を取り消さない） */
    async notify(p: NotifyPayload): Promise<boolean> {
      try {
        const res = await call('/notify', 'POST', p);
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}

export type RelayClient = ReturnType<typeof createRelayClient>;
