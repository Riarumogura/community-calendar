import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { can, canRemove, canSetRole, nextFreeColor, normalizeConfig, pruneRemoved } from '@community-calendar/shared';
import type { CommunityConfig, CommunitySettings, Member, NotifyPayload, Role } from '@community-calendar/shared';
import type { VerifyAccessToken } from './auth.js';
import type { ConfigStore } from './configStore.js';
import type { PostDiscord } from './discord.js';
import { formatNotify } from './format.js';

export type RelayEnv = {
  OWNER_EMAIL: string;
  ALLOWED_ORIGIN: string;
  APP_URL: string;
  DISCORD_WEBHOOK_URL?: string;
};
export type Deps = { verify: VerifyAccessToken; store: ConfigStore; postDiscord: PostDiscord; env: RelayEnv; logger?: boolean };

declare module 'fastify' {
  interface FastifyRequest { email: string }
}

const str = { type: 'string' } as const;
const dateTime = { type: 'string', format: 'date-time' } as const;
const eventSchema = {
  type: 'object',
  required: ['title', 'start', 'end', 'attendeeEmails'],
  properties: { title: { type: 'string', maxLength: 200 }, start: dateTime, end: dateTime, attendeeEmails: { type: 'array', maxItems: 50, items: str } },
};
const roleSchema = { enum: ['admin', 'member', 'viewer'] } as const;
const settingsProps = { membersCanCreate: { type: 'boolean' }, membersCanEditOthers: { type: 'boolean' } } as const;
const configSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'ownerEmail', 'communityCalendarId', 'groupColor', 'members', 'createdAt'],
  properties: {
    name: str, ownerEmail: str, communityCalendarId: str, groupColor: str, createdAt: str,
    members: {
      type: 'array', minItems: 1, maxItems: 8,
      items: {
        type: 'object', additionalProperties: false,
        required: ['email', 'name', 'color', 'calendarIds'],
        properties: { email: str, name: str, color: str, calendarIds: { type: 'array', maxItems: 20, items: str }, pictureUrl: str, role: roleSchema },
      },
    },
    settings: { type: 'object', additionalProperties: false, required: ['membersCanCreate', 'membersCanEditOthers'], properties: settingsProps },
    limits: { type: 'object', additionalProperties: false, required: ['maxMembers'], properties: { maxMembers: { type: 'integer', minimum: 1, maximum: 8 } } },
    removedMembers: {
      type: 'array', maxItems: 200,
      items: { type: 'object', additionalProperties: false, required: ['email', 'removedAt'], properties: { email: str, removedAt: str } },
    },
  },
};
const settingsPatchSchema = { type: 'object', additionalProperties: false, properties: settingsProps };
const addMemberSchema = {
  type: 'object', additionalProperties: false, required: ['email', 'role'],
  properties: { email: { type: 'string', maxLength: 254 }, role: roleSchema },
};
const setRoleSchema = { type: 'object', additionalProperties: false, required: ['role'], properties: { role: roleSchema } };
const patchSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    name: str,
    calendarIds: { type: 'array', maxItems: 20, items: { type: 'string', minLength: 1 } },
    pictureUrl: { type: 'string', pattern: '^https://' },
  },
};
const notifySchema = {
  type: 'object',
  required: ['kind'],
  properties: {
    kind: { enum: ['created', 'updated', 'deleted'] },
    event: eventSchema, before: eventSchema, after: eventSchema,
  },
  oneOf: [
    { properties: { kind: { const: 'created' } }, required: ['event'] },
    { properties: { kind: { const: 'deleted' } }, required: ['event'] },
    { properties: { kind: { const: 'updated' } }, required: ['before', 'after'] },
  ],
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function buildApp(deps: Deps) {
  const { verify, store, env } = deps;
  const app = Fastify({
    logger: deps.logger ?? true,
    trustProxy: '127.0.0.1',
    bodyLimit: 64 * 1024,
    // 余計なフィールドを黙って捨てず、型変換もせず、そのまま 400 にする
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false } },
  });

  app.register(cors, {
    origin: [env.ALLOWED_ORIGIN], // 配列指定だと一致した Origin にだけヘッダを返す
    methods: ['GET', 'PUT', 'PATCH', 'POST', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });
  app.register(rateLimit, { global: true, max: 30, timeWindow: '1 minute' });

  // rate-limit・cors の後に読み込まれるよう、ルートは 1 つのプラグインにまとめる
  app.register(async (r) => {
    r.decorateRequest('email', '');

    r.addHook('onRequest', async (req, reply) => {
      if (req.url === '/healthz') return;
      const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
      try {
        if (!m) throw new Error('no token');
        req.email = (await verify(m[1]!)).email;
      } catch {
        return reply.code(401).send({ error: 'unauthorized' });
      }
    });

    const isOwner = (email: string) => same(email, env.OWNER_EMAIL);
    const findMember = (c: CommunityConfig, email: string) => c.members.find((m) => same(m.email, email));

    r.get('/healthz', { config: { rateLimit: false } }, async () => ({ ok: true }));

    r.get('/config', async (req, reply) => {
      const c = await store.read();
      if (!c) return reply.code(isOwner(req.email) ? 404 : 403).send({ error: isOwner(req.email) ? 'not_found' : 'forbidden' });
      if (!findMember(c, req.email) && !isOwner(req.email)) return reply.code(403).send({ error: 'forbidden' });
      const n = normalizeConfig(c);
      return { ...n, removedMembers: pruneRemoved(n.removedMembers, new Date()) }; // 読むだけ。ファイルは書かない
    });

    r.put<{ Body: CommunityConfig }>('/config', { schema: { body: configSchema } }, async (req, reply) => {
      if (!isOwner(req.email)) return reply.code(403).send({ error: 'forbidden' });
      if (!same(req.body.ownerEmail, env.OWNER_EMAIL)) return reply.code(400).send({ error: 'owner_mismatch' });
      await store.update(() => req.body);
      return normalizeConfig(req.body);
    });

    r.patch<{ Body: { name?: string; calendarIds?: string[]; pictureUrl?: string } }>(
      '/config/members/me', { schema: { body: patchSchema } }, async (req, reply) => {
        const name = req.body.name?.trim();
        if (name !== undefined && (name.length < 1 || name.length > 40)) return reply.code(400).send({ error: 'invalid_name' });
        const st = { v: 'ok' as 'ok' | 'no_config' | 'not_member' };
        const next = await store.update((c) => {
          if (!c) { st.v = 'no_config'; return null; }
          if (!findMember(c, req.email)) { st.v = 'not_member'; return null; }
          return {
            ...c,
            members: c.members.map((m): Member => {
              if (!same(m.email, req.email)) return m;
              return {
                ...m,
                ...(name !== undefined && { name }),
                ...(req.body.calendarIds !== undefined && { calendarIds: req.body.calendarIds }),
                ...(req.body.pictureUrl !== undefined && { pictureUrl: req.body.pictureUrl }),
              };
            }),
          };
        });
        if (st.v === 'no_config') return reply.code(404).send({ error: 'not_found' });
        if (st.v === 'not_member') return reply.code(403).send({ error: 'forbidden' });
        return next;
      });

    type Outcome = 'ok' | 'no_config' | 'forbidden' | 'not_found' | 'limit_reached' | 'exists';
    const fail = (reply: { code(n: number): { send(b: unknown): unknown } }, o: Exclude<Outcome, 'ok'>) =>
      reply.code(o === 'no_config' || o === 'not_found' ? 404 : o === 'forbidden' ? 403 : o === 'exists' ? 409 : 400)
        .send({ error: o === 'no_config' ? 'not_found' : o });
    const lc = (e: string) => e.trim().toLowerCase();

    r.patch<{ Body: Partial<CommunitySettings> }>('/config/settings', { schema: { body: settingsPatchSchema } }, async (req, reply) => {
      const st = { v: 'ok' as Outcome };
      const next = await store.update((c) => {
        if (!c) { st.v = isOwner(req.email) ? 'no_config' : 'forbidden'; return null; }
        if (!can(c, req.email, 'changeSettings')) { st.v = 'forbidden'; return null; }
        return { ...c, settings: { ...normalizeConfig(c).settings, ...req.body } };
      });
      if (st.v !== 'ok') return fail(reply, st.v);
      return normalizeConfig(next!);
    });

    r.post<{ Body: { email: string; role: Role } }>('/config/members', { schema: { body: addMemberSchema } }, async (req, reply) => {
      const email = lc(req.body.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply.code(400).send({ error: 'invalid_email' });
      const st = { v: 'ok' as Outcome };
      const next = await store.update((c) => {
        if (!c) { st.v = isOwner(req.email) ? 'no_config' : 'forbidden'; return null; }
        if (!can(c, req.email, 'manageMembers') || (req.body.role === 'admin' && !can(c, req.email, 'manageAdmins'))) { st.v = 'forbidden'; return null; }
        if (same(c.ownerEmail, email) || findMember(c, email)) { st.v = 'exists'; return null; }
        if (c.members.length >= normalizeConfig(c).limits.maxMembers) { st.v = 'limit_reached'; return null; }
        const member: Member = { email, name: email.split('@')[0]!, color: nextFreeColor(c.members), calendarIds: [], role: req.body.role };
        const now = new Date();
        return {
          ...c,
          members: [...c.members, member],
          removedMembers: pruneRemoved(normalizeConfig(c).removedMembers, now).filter((x) => !same(x.email, email)),
        };
      });
      if (st.v !== 'ok') return fail(reply, st.v);
      return reply.code(201).send(normalizeConfig(next!));
    });

    r.patch<{ Params: { email: string }; Body: { role: Role } }>('/config/members/:email', { schema: { body: setRoleSchema } }, async (req, reply) => {
      const st = { v: 'ok' as Outcome };
      const next = await store.update((c) => {
        if (!c) { st.v = isOwner(req.email) ? 'no_config' : 'forbidden'; return null; }
        if (!can(c, req.email, 'manageMembers')) { st.v = 'forbidden'; return null; }
        if (!findMember(c, req.params.email)) { st.v = 'not_found'; return null; }
        if (!canSetRole(c, req.email, req.params.email, req.body.role)) { st.v = 'forbidden'; return null; }
        return { ...c, members: c.members.map((m) => (same(m.email, req.params.email) ? { ...m, role: req.body.role } : m)) };
      });
      if (st.v !== 'ok') return fail(reply, st.v);
      return normalizeConfig(next!);
    });

    r.delete<{ Params: { email: string } }>('/config/members/:email', async (req, reply) => {
      const st = { v: 'ok' as Outcome };
      const next = await store.update((c) => {
        if (!c) { st.v = isOwner(req.email) ? 'no_config' : 'forbidden'; return null; }
        if (!can(c, req.email, 'manageMembers')) { st.v = 'forbidden'; return null; }
        const target = findMember(c, req.params.email);
        if (!target) { st.v = 'not_found'; return null; }
        if (!canRemove(c, req.email, req.params.email)) { st.v = 'forbidden'; return null; }
        const now = new Date();
        return {
          ...c,
          members: c.members.filter((m) => !same(m.email, req.params.email)),
          removedMembers: [
            ...pruneRemoved(normalizeConfig(c).removedMembers, now).filter((x) => !same(x.email, target.email)),
            { email: lc(target.email), removedAt: now.toISOString() },
          ],
        };
      });
      if (st.v !== 'ok') return fail(reply, st.v);
      return normalizeConfig(next!);
    });

    r.post<{ Body: NotifyPayload }>('/notify', { schema: { body: notifySchema } }, async (req, reply) => {
      const c = await store.read();
      const me = c && findMember(c, req.email);
      if (!c || !me || !can(c, req.email, 'createEvent')) return reply.code(403).send({ error: 'forbidden' });
      const nameOf = (email: string) => findMember(c, email)?.name ?? email.split('@')[0]!;
      let content = formatNotify(req.body, me.name, nameOf, env.APP_URL);
      if (content.length > 2000) content = content.slice(0, 1999) + '…';
      try {
        if (!env.DISCORD_WEBHOOK_URL) throw new Error('webhook not configured');
        await deps.postDiscord(env.DISCORD_WEBHOOK_URL, { content, allowed_mentions: { parse: [] } });
      } catch (e) {
        // 原因の把握用。Webhook URL・トークンは絶対に出さない（HTTP ステータスかエラー名だけ）
        req.log.warn({ discordStatus: (e as { status?: number }).status, errName: (e as Error).name }, 'discord post failed');
        return reply.code(502).send({ error: 'discord_failed' });
      }
      return reply.code(204).send();
    });
  });

  return app;
}
