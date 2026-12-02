import { describe, expect, test, vi } from 'vitest';
import { normalizeConfig, type CommunityConfig, type NotifyPayload } from '@community-calendar/shared';
import { AuthExpiredError } from '../google/calendar';
import { createRelayClient, RelayError, RelayUnreachableError } from './client';
import { loadConfigWithCache } from './configCache';

const cfg: CommunityConfig = {
  name: 'テスト', ownerEmail: 'owner@example.com', communityCalendarId: 'cal1',
  groupColor: '#e5484d', createdAt: '2026-01-01T00:00:00.000Z',
  members: [{ email: 'owner@example.com', name: 'Owner', color: '#4f7cff', calendarIds: ['primary'] }],
};
const payload: NotifyPayload = {
  kind: 'created',
  event: { title: 't', start: '2026-01-01T00:00:00Z', end: '2026-01-01T01:00:00Z', attendeeEmails: ['a@example.com'] },
};
const res = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const mk = (f: ReturnType<typeof vi.fn>, base = 'https://relay.example.com') =>
  createRelayClient(base, () => 'tok', f as unknown as typeof fetch);

function memStorage(init: Record<string, string> = {}): Storage {
  const m = new Map(Object.entries(init));
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('createRelayClient', () => {
  test('getConfig: 200 → ok、404 → none、403 → forbidden', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(200, cfg))
      .mockResolvedValueOnce(res(404, { error: 'not_found' }))
      .mockResolvedValueOnce(res(403, { error: 'forbidden' }));
    const c = mk(f, 'https://relay.example.com/');
    expect(await c.getConfig()).toEqual({ status: 'ok', config: normalizeConfig(cfg) });
    expect(await c.getConfig()).toEqual({ status: 'none' });
    expect(await c.getConfig()).toEqual({ status: 'forbidden' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://relay.example.com/config');
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  test('getConfig: 401 → AuthExpiredError', async () => {
    const c = mk(vi.fn().mockResolvedValue(res(401)));
    await expect(c.getConfig()).rejects.toBeInstanceOf(AuthExpiredError);
  });

  test('getConfig: 5xx と通信失敗 → RelayUnreachableError', async () => {
    await expect(mk(vi.fn().mockResolvedValue(res(503))).getConfig()).rejects.toBeInstanceOf(RelayUnreachableError);
    await expect(mk(vi.fn().mockRejectedValue(new TypeError('fail'))).getConfig()).rejects.toBeInstanceOf(RelayUnreachableError);
  });

  test('その他の非 2xx は status を含む Error', async () => {
    await expect(mk(vi.fn().mockResolvedValue(res(429))).getConfig()).rejects.toThrow(/429/);
  });

  test('putConfig: PUT /config に JSON と認証ヘッダを送る', async () => {
    const f = vi.fn().mockResolvedValue(res(200, cfg));
    await mk(f).putConfig(cfg);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://relay.example.com/config');
    expect(init.method).toBe('PUT');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(cfg);
  });

  test('patchMe: PATCH /config/members/me、更新後の設定を返す', async () => {
    const f = vi.fn().mockResolvedValue(res(200, cfg));
    const out = await mk(f).patchMe({ name: 'X' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://relay.example.com/config/members/me');
    expect(init.method).toBe('PATCH');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ name: 'X' });
    expect(out).toEqual(normalizeConfig(cfg));
  });

  test('notify: 204 → true', async () => {
    const f = vi.fn().mockResolvedValue(res(204));
    expect(await mk(f).notify(payload)).toBe(true);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://relay.example.com/notify');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(payload);
  });

  test('notify: 502 でも例外にせず false', async () => {
    expect(await mk(vi.fn().mockResolvedValue(res(502))).notify(payload)).toBe(false);
  });

  test('notify: 通信失敗・401 でも false', async () => {
    expect(await mk(vi.fn().mockRejectedValue(new TypeError('x'))).notify(payload)).toBe(false);
    expect(await mk(vi.fn().mockResolvedValue(res(401))).notify(payload)).toBe(false);
  });
});

describe('loadConfigWithCache', () => {
  const KEY = 'cc.config.v1';
  const clientOf = (fn: () => Promise<unknown>) => ({ getConfig: fn }) as unknown as ReturnType<typeof createRelayClient>;

  test('loadConfigWithCache: 取れたら localStorage("cc.config.v1") に保存して fromCache:false', async () => {
    const s = memStorage();
    const r = await loadConfigWithCache(clientOf(async () => ({ status: 'ok', config: cfg })), s);
    expect(r).toEqual({ result: { status: 'ok', config: cfg }, fromCache: false });
    expect(JSON.parse(s.getItem(KEY)!)).toEqual(cfg);
  });

  test('none / forbidden は控えを消す', async () => {
    for (const status of ['none', 'forbidden']) {
      const s = memStorage({ [KEY]: JSON.stringify(cfg) });
      const r = await loadConfigWithCache(clientOf(async () => ({ status })), s);
      expect(r).toEqual({ result: { status }, fromCache: false });
      expect(s.getItem(KEY)).toBeNull();
    }
  });

  test('loadConfigWithCache: 中継に届かないときは控えを返して fromCache:true（控えも無ければ例外）', async () => {
    const down = clientOf(async () => { throw new RelayUnreachableError('down'); });
    const r = await loadConfigWithCache(down, memStorage({ [KEY]: JSON.stringify(cfg) }));
    expect(r).toEqual({ result: { status: 'ok', config: cfg }, fromCache: true });
    await expect(loadConfigWithCache(down, memStorage())).rejects.toBeInstanceOf(RelayUnreachableError);
    await expect(loadConfigWithCache(down, memStorage({ [KEY]: '{broken' }))).rejects.toBeInstanceOf(RelayUnreachableError);
  });

  test('AuthExpiredError は控えがあっても投げ直す', async () => {
    const c = clientOf(async () => { throw new AuthExpiredError('x'); });
    await expect(loadConfigWithCache(c, memStorage({ [KEY]: JSON.stringify(cfg) }))).rejects.toBeInstanceOf(AuthExpiredError);
  });

  test('patchSettings/addMember/setRole/removeMember: メソッド・パス・body、結果は normalize 済み', async () => {
    const f = vi.fn().mockImplementation(async () => res(200, cfg));
    const c = mk(f);
    const r = await c.patchSettings({ membersCanCreate: false });
    expect(r.settings).toBeDefined();
    await c.addMember('a+b@example.com', 'admin');
    await c.setRole('a+b@example.com', 'member');
    await c.removeMember('a+b@example.com');
    const calls = f.mock.calls.map(([u, i]) => [u, i.method, i.body]);
    expect(calls).toEqual([
      ['https://relay.example.com/config/settings', 'PATCH', JSON.stringify({ membersCanCreate: false })],
      ['https://relay.example.com/config/members', 'POST', JSON.stringify({ email: 'a+b@example.com', role: 'admin' })],
      ['https://relay.example.com/config/members/a%2Bb%40example.com', 'PATCH', JSON.stringify({ role: 'member' })],
      ['https://relay.example.com/config/members/a%2Bb%40example.com', 'DELETE', undefined],
    ]);
  });

  test('getConfig と patchMe の結果も normalize される', async () => {
    const f = vi.fn().mockImplementation(async () => res(200, cfg));
    const c = mk(f);
    const g = await c.getConfig();
    expect(g.status === 'ok' && g.config.settings).toBeDefined();
    expect((await c.patchMe({ name: 'x' })).settings).toBeDefined();
  });

  test('403/409/400 は RelayError（status と code を持つ）', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(403, { error: 'forbidden' }))
      .mockResolvedValueOnce(res(409, { error: 'exists' }))
      .mockResolvedValueOnce(res(400, { error: 'limit_reached' }));
    const c = mk(f);
    await expect(c.removeMember('a@example.com')).rejects.toMatchObject({ status: 403, code: 'forbidden' });
    const e = await c.addMember('a@example.com', 'member').catch((x) => x);
    expect(e).toBeInstanceOf(RelayError);
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/409/);
    await expect(c.addMember('a@example.com', 'member')).rejects.toMatchObject({ status: 400, code: 'limit_reached' });
  });
});
