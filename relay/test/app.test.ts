import { expect, test, vi } from 'vitest';
import type { CommunityConfig, NotifyPayload } from '@community-calendar/shared';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createConfigStore } from '../src/configStore.js';

const ORIGIN = 'https://riarumogura.github.io';
const env = {
  OWNER_EMAIL: 'Owner@example.com', ALLOWED_ORIGIN: ORIGIN, APP_URL: 'https://riarumogura.github.io/community-calendar/',
  DISCORD_WEBHOOK_URL: 'https://discord.invalid/webhook-test',
};
const config = (): CommunityConfig => ({
  name: 'C', ownerEmail: 'owner@example.com', communityCalendarId: 'cal', groupColor: '#e5484d',
  members: [
    { email: 'owner@example.com', name: 'オーナー', color: '#4f7cff', calendarIds: ['o1'] },
    { email: 'b@example.com', name: 'B', color: '#2fb67c', calendarIds: ['b1'] },
  ],
  createdAt: '2026-12-01T00:00:00Z',
});
const verify = async (t: string) => {
  const m: Record<string, string> = { owner: 'owner@example.com', b: 'B@Example.com', out: 'out@example.com' };
  if (!m[t]) throw new Error('bad');
  return { email: m[t] };
};
const setup = (initial: CommunityConfig | null = config(), e: Record<string, string | undefined> = env) => {
  let cur = initial;
  let chain: Promise<unknown> = Promise.resolve();
  const store = {
    read: async () => cur,
    write: async (c: CommunityConfig) => { cur = c; },
    update: (fn: (c: CommunityConfig | null) => CommunityConfig | null | Promise<CommunityConfig | null>) => {
      const n = chain.then(async () => { const next = await fn(cur); if (next) cur = next; return next; });
      chain = n.catch(() => undefined);
      return n;
    },
  };
  const postDiscord = vi.fn(async (_u: string, _b: { content: string; allowed_mentions: { parse: [] } }) => {});
  const app = buildApp({ verify, store, postDiscord, env: e as any, logger: false });
  return { app, postDiscord, get cur() { return cur; } };
};
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const ev = { title: 'ボドゲ会', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T23:00:00+09:00', attendeeEmails: ['owner@example.com', 'x@example.com'] };

test('healthz は認証なし', async () => {
  const r = await setup().app.inject('/healthz');
  expect(r.statusCode).toBe(200);
  expect(r.json()).toEqual({ ok: true });
});

test('トークン無し・不正トークンは 401', async () => {
  const { app } = setup();
  expect((await app.inject('/config')).statusCode).toBe(401);
  const r = await app.inject({ url: '/config', headers: auth('nope') });
  expect(r.statusCode).toBe(401);
  expect(r.json()).toEqual({ error: 'unauthorized' });
});

test('設定が無いとき GET /config は OWNER_EMAIL で 404、他人は 403', async () => {
  const { app } = setup(null);
  expect((await app.inject({ url: '/config', headers: auth('owner') })).statusCode).toBe(404);
  expect((await app.inject({ url: '/config', headers: auth('b') })).statusCode).toBe(403);
});

test('GET /config はメンバーに返し、非メンバーは 403', async () => {
  const { app } = setup();
  const r = await app.inject({ url: '/config', headers: auth('b') });
  expect(r.statusCode).toBe(200);
  expect(r.json()).toEqual(norm(config()));
  expect((await app.inject({ url: '/config', headers: auth('out') })).statusCode).toBe(403);
});

test('PUT /config は OWNER_EMAIL だけ', async () => {
  const s = setup(null);
  expect((await s.app.inject({ method: 'PUT', url: '/config', headers: auth('b'), payload: config() })).statusCode).toBe(403);
  const ok = await s.app.inject({ method: 'PUT', url: '/config', headers: auth('owner'), payload: config() });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toEqual(norm(config()));
  expect(s.cur).toEqual(config());
});

test('PUT /config は不正な body と ownerEmail 不一致を 400', async () => {
  const { app } = setup(null);
  const bad = { ...config(), members: [] };
  expect((await app.inject({ method: 'PUT', url: '/config', headers: auth('owner'), payload: bad })).statusCode).toBe(400);
  const other = { ...config(), ownerEmail: 'someone@example.com' };
  expect((await app.inject({ method: 'PUT', url: '/config', headers: auth('owner'), payload: other })).statusCode).toBe(400);
});

test('PATCH /config/members/me は本人の行だけ変える', async () => {
  const s = setup();
  const r = await s.app.inject({ method: 'PATCH', url: '/config/members/me', headers: auth('b'), payload: { name: ' Bちゃん ', calendarIds: ['b2'], pictureUrl: 'https://example.com/p.png' } });
  expect(r.statusCode).toBe(200);
  const out = r.json() as CommunityConfig;
  expect(out.members[1]).toEqual({ email: 'b@example.com', name: 'Bちゃん', color: '#2fb67c', calendarIds: ['b2'], pictureUrl: 'https://example.com/p.png' });
  expect(out.members[0]).toEqual(config().members[0]);
  expect(s.cur).toEqual(out);
});

test('PATCH は他のフィールド・不正値を 400、非メンバー 403、設定無し 404', async () => {
  const { app } = setup();
  const p = (payload: object, t = 'b') => app.inject({ method: 'PATCH', url: '/config/members/me', headers: auth(t), payload });
  expect((await p({ email: 'evil@example.com' })).statusCode).toBe(400);
  expect((await p({ color: '#000000' })).statusCode).toBe(400);
  expect((await p({ name: '' })).statusCode).toBe(400);
  expect((await p({ pictureUrl: 'http://example.com/p.png' })).statusCode).toBe(400);
  expect((await p({ calendarIds: ['']})).statusCode).toBe(400);
  expect((await p({ name: 'x' }, 'out')).statusCode).toBe(403);
  expect((await setup(null).app.inject({ method: 'PATCH', url: '/config/members/me', headers: auth('owner'), payload: { name: 'x' } })).statusCode).toBe(404);
});

test('POST /notify はメンバー以外 403（設定無しも 403）', async () => {
  const s = setup();
  const r = await s.app.inject({ method: 'POST', url: '/notify', headers: auth('out'), payload: { kind: 'created', event: ev } });
  expect(r.statusCode).toBe(403);
  expect((await setup(null).app.inject({ method: 'POST', url: '/notify', headers: auth('owner'), payload: { kind: 'created', event: ev } })).statusCode).toBe(403);
  expect(s.postDiscord).not.toHaveBeenCalled();
});

test('POST /notify は content と allowed_mentions:{parse:[]} を送り、投稿者名は検証済みメールから引く', async () => {
  const s = setup();
  const payload: NotifyPayload = { kind: 'created', event: ev };
  const r = await s.app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: { ...payload, actorName: '偽者' } });
  expect(r.statusCode).toBe(204);
  expect(s.postDiscord).toHaveBeenCalledWith(env.DISCORD_WEBHOOK_URL, {
    content: '📅 Bさんが全体の予定を作成しました｜ボドゲ会｜12/12(土) 19:00–23:00｜参加: オーナー・x｜' + env.APP_URL,
    allowed_mentions: { parse: [] },
  });
});

test('POST /notify は不正な body を 400、長すぎる本文は 2000 字以内に切る', async () => {
  const s = setup();
  expect((await s.app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: { kind: 'nope' } })).statusCode).toBe(400);
  const long = { kind: 'created', event: { ...ev, attendeeEmails: Array.from({ length: 50 }, (_, i) => `${'あ'.repeat(60)}${i}@example.com`) } };
  expect((await s.app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: long })).statusCode).toBe(204);
  const content = s.postDiscord.mock.calls[0]![1].content;
  expect(content.length).toBe(2000);
  expect(content.endsWith('…')).toBe(true);
});

test('Discord が失敗（throw / webhook 未設定）したら 502', async () => {
  const s = setup();
  s.postDiscord.mockRejectedValueOnce(new Error('boom'));
  const r = await s.app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: { kind: 'deleted', event: ev } });
  expect(r.statusCode).toBe(502);
  expect(r.json()).toEqual({ error: 'discord_failed' });
  const u = setup(config(), { ...env, DISCORD_WEBHOOK_URL: undefined });
  expect((await u.app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: { kind: 'deleted', event: ev } })).statusCode).toBe(502);
  expect(u.postDiscord).not.toHaveBeenCalled();
});

test('Origin が ALLOWED_ORIGIN 以外なら CORS ヘッダを返さない', async () => {
  const { app } = setup();
  const ok = await app.inject({ url: '/healthz', headers: { origin: ORIGIN } });
  expect(ok.headers['access-control-allow-origin']).toBe(ORIGIN);
  const ng = await app.inject({ url: '/healthz', headers: { origin: 'https://evil.example.com' } });
  expect(ng.headers['access-control-allow-origin']).toBeUndefined();
});

test('1 分 30 回を超えると 429（healthz は対象外）', async () => {
  const { app } = setup();
  for (let i = 0; i < 40; i++) expect((await app.inject('/healthz')).statusCode).toBe(200);
  for (let i = 0; i < 30; i++) expect((await app.inject({ url: '/config', headers: auth('b') })).statusCode).toBe(200);
  expect((await app.inject({ url: '/config', headers: auth('b') })).statusCode).toBe(429);
});

test('別メンバーの PATCH が同時に来ても両方保存される', async () => {
  const store = createConfigStore(await mkdtemp(join(tmpdir(), 'cc-')));
  await store.write(config());
  const app = buildApp({ verify, store, postDiscord: async () => {}, env: env as any, logger: false });
  const patch = (t: string, name: string) => app.inject({ method: 'PATCH', url: '/config/members/me', headers: auth(t), payload: { name } });
  const rs = await Promise.all([patch('owner', 'O2'), patch('b', 'B2')]);
  expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
  expect((await store.read())!.members.map((m) => m.name)).toEqual(['O2', 'B2']);
});

test('POST /notify は title 201 文字・不正な日時を 400', async () => {
  const { app } = setup();
  const post = (event: object) => app.inject({ method: 'POST', url: '/notify', headers: auth('b'), payload: { kind: 'created', event } });
  expect((await post({ ...ev, title: 'a'.repeat(201) })).statusCode).toBe(400);
  expect((await post({ ...ev, title: 'a'.repeat(200) })).statusCode).toBe(204);
  expect((await post({ ...ev, start: 'yesterday' })).statusCode).toBe(400);
  expect((await post({ ...ev, end: '2026-13-40' })).statusCode).toBe(400);
});

// ---- Task 2: 役割・設定・メンバー管理 ----
const norm = (c: CommunityConfig) => ({
  ...c,
  members: c.members.map((m) => ({ ...m, role: m.role ?? 'member' })),
  settings: { membersCanCreate: true, membersCanEditOthers: false },
  limits: { maxMembers: 4 },
  removedMembers: [] as { email: string; removedAt: string }[],
});
const roleCfg = (): CommunityConfig => ({
  ...config(),
  members: [
    { email: 'owner@example.com', name: 'オーナー', color: '#4f7cff', calendarIds: [] },
    { email: 'adm@example.com', name: 'A', color: '#2fb67c', calendarIds: [], role: 'admin' },
    { email: 'b@example.com', name: 'B', color: '#f2994a', calendarIds: [], role: 'member' },
    { email: 'v@example.com', name: 'V', color: '#c45ad8', calendarIds: [], role: 'viewer' },
  ],
});
const verify2 = async (t: string) => {
  const m: Record<string, string> = { owner: 'owner@example.com', adm: 'Adm@Example.com', b: 'B@Example.com', v: 'v@example.com', out: 'out@example.com' };
  if (!m[t]) throw new Error('bad');
  return { email: m[t] };
};
const setup2 = (initial: CommunityConfig | null) => {
  let cur = initial;
  const store = {
    read: async () => cur,
    write: async (c: CommunityConfig) => { cur = c; },
    update: async (fn: (c: CommunityConfig | null) => CommunityConfig | null | Promise<CommunityConfig | null>) => {
      const next = await fn(cur); if (next) cur = next; return next;
    },
  };
  const postDiscord = vi.fn(async () => {});
  const app = buildApp({ verify: verify2, store, postDiscord, env: env as any, logger: false });
  return { app, postDiscord, get cur() { return cur; } };
};
const call = (s: ReturnType<typeof setup2>, method: any, url: string, who: string, payload?: unknown) =>
  s.app.inject({ method, url, headers: auth(who), ...(payload !== undefined && { payload: payload as any }) });

test('古い設定ファイルでも GET は初期値つき、PATCH /me と notify は今までどおり', async () => {
  const s = setup2(config());
  const g = await call(s, 'GET', '/config', 'owner');
  expect(g.json()).toEqual(norm(config()));
  const p = await call(s, 'PATCH', '/config/members/me', 'b', { name: 'BB' });
  expect(p.statusCode).toBe(200);
  expect((await call(s, 'POST', '/notify', 'b', { kind: 'created', event: ev })).statusCode).toBe(204);
});

test('PATCH /config/settings はオーナー・管理者だけ', async () => {
  const s = setup2(roleCfg());
  expect((await call(s, 'PATCH', '/config/settings', 'b', { membersCanCreate: false })).statusCode).toBe(403);
  expect((await call(s, 'PATCH', '/config/settings', 'v', { membersCanCreate: false })).statusCode).toBe(403);
  expect(s.cur!.settings).toBeUndefined();
  const a = await call(s, 'PATCH', '/config/settings', 'adm', { membersCanCreate: false });
  expect(a.statusCode).toBe(200);
  expect(a.json().settings).toEqual({ membersCanCreate: false, membersCanEditOthers: false });
  const o = await call(s, 'PATCH', '/config/settings', 'owner', { membersCanEditOthers: true });
  expect(o.json().settings).toEqual({ membersCanCreate: false, membersCanEditOthers: true });
  expect((await call(s, 'PATCH', '/config/settings', 'owner', { foo: 1 })).statusCode).toBe(400);
  expect((await call(s, 'PATCH', '/config/settings', 'owner', { membersCanCreate: 'x' })).statusCode).toBe(400);
  expect((await call(setup2(null), 'PATCH', '/config/settings', 'owner', {})).statusCode).toBe(404);
});

test('POST /config/members: 管理者は member/viewer を追加できるが admin は 403。上限4で limit_reached。大文字違いは 409', async () => {
  const c = roleCfg(); c.members = c.members.slice(0, 3);
  const s = setup2(c);
  expect((await call(s, 'POST', '/config/members', 'adm', { email: 'n@example.com', role: 'admin' })).statusCode).toBe(403);
  expect((await call(s, 'POST', '/config/members', 'b', { email: 'n@example.com', role: 'member' })).statusCode).toBe(403);
  expect((await call(s, 'POST', '/config/members', 'adm', { email: 'bad', role: 'member' })).statusCode).toBe(400);
  expect((await call(s, 'POST', '/config/members', 'adm', { email: 'B@EXAMPLE.com', role: 'member' })).statusCode).toBe(409);
  expect((await call(s, 'POST', '/config/members', 'adm', { email: 'Owner@example.com', role: 'member' })).statusCode).toBe(409);
  const ok = await call(s, 'POST', '/config/members', 'adm', { email: 'n@example.com', role: 'viewer' });
  expect(ok.statusCode).toBe(201);
  expect(ok.json().members).toHaveLength(4);
  const full = await call(s, 'POST', '/config/members', 'owner', { email: 'm@example.com', role: 'member' });
  expect(full.statusCode).toBe(400);
  expect(full.json()).toEqual({ error: 'limit_reached' });
  const o = await call(setup2({ ...c }), 'POST', '/config/members', 'owner', { email: 'n@example.com', role: 'admin' });
  expect(o.statusCode).toBe(201);
});

test('POST /config/members は色を nextFreeColor、名前を @ の前で付け、removedMembers にいれば消す', async () => {
  const c = roleCfg(); c.members = c.members.slice(0, 2);
  c.removedMembers = [{ email: 'N@example.com', removedAt: new Date().toISOString() }, { email: 'old@example.com', removedAt: '2020-01-01T00:00:00Z' }];
  const s = setup2(c);
  const r = await call(s, 'POST', '/config/members', 'owner', { email: ' New.Person@Example.com ', role: 'member' });
  expect(r.statusCode).toBe(201);
  const m = r.json().members.at(-1);
  expect(m).toEqual({ email: 'new.person@example.com', name: 'new.person', color: '#f2994a', calendarIds: [], role: 'member' });
  const c2 = roleCfg(); c2.members = c2.members.slice(0, 2);
  c2.removedMembers = [{ email: 'N@example.com', removedAt: new Date().toISOString() }, { email: 'old@example.com', removedAt: '2020-01-01T00:00:00Z' }];
  const s2 = setup2(c2);
  const r2 = await call(s2, 'POST', '/config/members', 'owner', { email: 'n@example.com', role: 'member' });
  expect(r2.json().removedMembers).toEqual([]);
});

test('PATCH /config/members/:email は canSetRole どおり。%40・大文字違いでも見つかる。自分自身 403、いない人 404', async () => {
  const s = setup2(roleCfg());
  const r = await call(s, 'PATCH', '/config/members/B%40EXAMPLE.com', 'owner', { role: 'admin' });
  expect(r.statusCode).toBe(200);
  expect(r.json().members.find((m: any) => m.email === 'b@example.com').role).toBe('admin');
  expect((await call(s, 'PATCH', '/config/members/v@example.com', 'adm', { role: 'admin' })).statusCode).toBe(403);
  expect((await call(s, 'PATCH', '/config/members/v@example.com', 'v', { role: 'member' })).statusCode).toBe(403);
  expect((await call(s, 'PATCH', '/config/members/adm@example.com', 'adm', { role: 'member' })).statusCode).toBe(403);
  expect((await call(s, 'PATCH', '/config/members/owner@example.com', 'adm', { role: 'member' })).statusCode).toBe(403);
  expect((await call(s, 'PATCH', '/config/members/nobody@example.com', 'owner', { role: 'member' })).statusCode).toBe(404);
  expect((await call(s, 'PATCH', '/config/members/v@example.com', 'owner', { role: 'owner' })).statusCode).toBe(400);
  expect((await call(s, 'PATCH', '/config/members/v%40example.com', 'adm', { role: 'member' })).statusCode).toBe(200);
});

test('DELETE /config/members/:email は canRemove どおり、removedMembers に追加し 90 日超は消す', async () => {
  const c = roleCfg();
  c.removedMembers = [{ email: 'old@example.com', removedAt: '2020-01-01T00:00:00Z' }, { email: 'recent@example.com', removedAt: new Date().toISOString() }];
  const s = setup2(c);
  expect((await call(s, 'DELETE', '/config/members/adm@example.com', 'adm')).statusCode).toBe(403);
  expect((await call(s, 'DELETE', '/config/members/adm@example.com', 'b')).statusCode).toBe(403);
  expect((await call(s, 'DELETE', '/config/members/owner@example.com', 'adm')).statusCode).toBe(403);
  expect((await call(s, 'DELETE', '/config/members/zzz@example.com', 'adm')).statusCode).toBe(404);
  const r = await call(s, 'DELETE', '/config/members/V%40Example.com', 'adm');
  expect(r.statusCode).toBe(200);
  const j = r.json();
  expect(j.members.map((m: any) => m.email)).not.toContain('v@example.com');
  expect(j.removedMembers.map((x: any) => x.email)).toEqual(['recent@example.com', 'v@example.com']);
  expect(Date.now() - new Date(j.removedMembers[1].removedAt).getTime()).toBeLessThan(10000);
  expect((await call(s, 'DELETE', '/config/members/adm@example.com', 'owner')).statusCode).toBe(200);
});

test('POST /notify: 閲覧のみと作成オフのメンバーは 403、作成オンのメンバーは 204', async () => {
  const s = setup2(roleCfg());
  const n = { kind: 'created', event: ev };
  expect((await call(s, 'POST', '/notify', 'v', n)).statusCode).toBe(403);
  expect((await call(s, 'POST', '/notify', 'b', n)).statusCode).toBe(204);
  await call(s, 'PATCH', '/config/settings', 'owner', { membersCanCreate: false });
  expect((await call(s, 'POST', '/notify', 'b', n)).statusCode).toBe(403);
  expect((await call(s, 'POST', '/notify', 'adm', n)).statusCode).toBe(204);
});

test('PUT /config はオーナーだけ。role・settings を含む body も受け付ける', async () => {
  const s = setup2(null);
  const body = { ...roleCfg(), settings: { membersCanCreate: false, membersCanEditOthers: true }, limits: { maxMembers: 6 }, removedMembers: [{ email: 'x@example.com', removedAt: '2026-01-01T00:00:00Z' }] };
  expect((await call(s, 'PUT', '/config', 'adm', body)).statusCode).toBe(403);
  const r = await call(s, 'PUT', '/config', 'owner', body);
  expect(r.statusCode).toBe(200);
  expect(r.json().limits).toEqual({ maxMembers: 6 });
  expect((await call(s, 'PUT', '/config', 'owner', { ...body, role: 'x' })).statusCode).toBe(400);
});

test('CORS は DELETE を許可する', async () => {
  const r = await setup2(roleCfg()).app.inject({ method: 'OPTIONS', url: '/config/members/b', headers: { origin: ORIGIN, 'access-control-request-method': 'DELETE' } });
  expect(r.headers['access-control-allow-methods']).toContain('DELETE');
});

test('部外者・権限の無い人は、対象の有無や設定の有無に関わらず 403（存在を漏らさない）', async () => {
  const s = setup2(roleCfg());
  for (const who of ['out', 'b', 'v']) {
    expect((await call(s, 'PATCH', '/config/settings', who, { membersCanCreate: false })).statusCode).toBe(403);
    expect((await call(s, 'POST', '/config/members', who, { email: 'n@example.com', role: 'member' })).statusCode).toBe(403);
    for (const t of ['v@example.com', 'nobody@example.com']) {
      expect((await call(s, 'PATCH', `/config/members/${t}`, who, { role: 'member' })).statusCode).toBe(403);
      expect((await call(s, 'DELETE', `/config/members/${t}`, who)).statusCode).toBe(403);
    }
  }
  expect((await call(s, 'PATCH', '/config/members/nobody@example.com', 'adm', { role: 'member' })).statusCode).toBe(404);
  expect((await call(s, 'DELETE', '/config/members/nobody@example.com', 'adm')).statusCode).toBe(404);
  // 設定が無いとき: オーナーだけ 404、他は 403
  const n = setup2(null);
  expect((await call(n, 'PATCH', '/config/settings', 'owner', {})).statusCode).toBe(404);
  for (const who of ['out', 'b']) {
    expect((await call(n, 'PATCH', '/config/settings', who, {})).statusCode).toBe(403);
    expect((await call(n, 'POST', '/config/members', who, { email: 'n@example.com', role: 'member' })).statusCode).toBe(403);
    expect((await call(n, 'PATCH', '/config/members/x@example.com', who, { role: 'member' })).statusCode).toBe(403);
    expect((await call(n, 'DELETE', '/config/members/x@example.com', who)).statusCode).toBe(403);
  }
  expect((await call(n, 'DELETE', '/config/members/x@example.com', 'owner')).statusCode).toBe(404);
});

test('GET /config は 90 日を過ぎた removedMembers を返さない（ファイルは書き換えない）', async () => {
  const day = 86400000;
  const c = roleCfg();
  c.removedMembers = [
    { email: 'old@example.com', removedAt: new Date(Date.now() - 91 * day).toISOString() },
    { email: 'recent@example.com', removedAt: new Date(Date.now() - 89 * day).toISOString() },
  ];
  const s = setup2(c);
  const g = await call(s, 'GET', '/config', 'owner');
  expect(g.json().removedMembers.map((x: any) => x.email)).toEqual(['recent@example.com']);
  expect(s.cur!.removedMembers).toHaveLength(2);
});
