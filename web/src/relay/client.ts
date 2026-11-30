import type { CommunityConfig, NotifyPayload } from '@community-calendar/shared';
import { AuthExpiredError } from '../google/calendar';

export type ConfigResult =
  | { status: 'ok'; config: CommunityConfig }
  | { status: 'none' } // 設定がまだ無い（呼んだのは作成者）
  | { status: 'forbidden' };

/** 中継に届かない（通信失敗または 5xx） */
export class RelayUnreachableError extends Error {}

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

  function fail(res: Response, what: string): never {
    const msg = `${what} failed: ${res.status}`;
    if (res.status === 401) throw new AuthExpiredError(msg);
    if (res.status >= 500) throw new RelayUnreachableError(msg);
    throw new Error(msg);
  }

  return {
    async getConfig(): Promise<ConfigResult> {
      const res = await call('/config', 'GET');
      if (res.status === 404) return { status: 'none' };
      if (res.status === 403) return { status: 'forbidden' };
      if (!res.ok) fail(res, 'GET /config');
      return { status: 'ok', config: (await res.json()) as CommunityConfig };
    },
    async putConfig(c: CommunityConfig): Promise<void> {
      const res = await call('/config', 'PUT', c);
      if (!res.ok) fail(res, 'PUT /config');
    },
    async patchMe(p: { name?: string; calendarIds?: string[]; pictureUrl?: string }): Promise<CommunityConfig> {
      const res = await call('/config/members/me', 'PATCH', p);
      if (!res.ok) fail(res, 'PATCH /config/members/me');
      return (await res.json()) as CommunityConfig;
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
