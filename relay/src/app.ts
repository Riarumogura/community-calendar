import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { CommunityConfig, Member, NotifyPayload } from '@community-calendar/shared';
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
const eventSchema = {
  type: 'object',
  required: ['title', 'start', 'end', 'attendeeEmails'],
  properties: { title: str, start: str, end: str, attendeeEmails: { type: 'array', maxItems: 50, items: str } },
};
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
        properties: { email: str, name: str, color: str, calendarIds: { type: 'array', maxItems: 20, items: str }, pictureUrl: str },
      },
    },
  },
};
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
    trustProxy: true,
    bodyLimit: 64 * 1024,
    // 余計なフィールドを黙って捨てず、型変換もせず、そのまま 400 にする
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false } },
  });

  app.register(cors, {
    origin: [env.ALLOWED_ORIGIN], // 配列指定だと一致した Origin にだけヘッダを返す
    methods: ['GET', 'PUT', 'PATCH', 'POST'],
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
      return c;
    });

    r.put<{ Body: CommunityConfig }>('/config', { schema: { body: configSchema } }, async (req, reply) => {
      if (!isOwner(req.email)) return reply.code(403).send({ error: 'forbidden' });
      if (!same(req.body.ownerEmail, env.OWNER_EMAIL)) return reply.code(400).send({ error: 'owner_mismatch' });
      await store.write(req.body);
      return req.body;
    });

    r.patch<{ Body: { name?: string; calendarIds?: string[]; pictureUrl?: string } }>(
      '/config/members/me', { schema: { body: patchSchema } }, async (req, reply) => {
        const c = await store.read();
        if (!c) return reply.code(404).send({ error: 'not_found' });
        if (!findMember(c, req.email)) return reply.code(403).send({ error: 'forbidden' });
        const name = req.body.name?.trim();
        if (name !== undefined && (name.length < 1 || name.length > 40)) return reply.code(400).send({ error: 'invalid_name' });
        const next: CommunityConfig = {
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
        await store.write(next);
        return next;
      });

    r.post<{ Body: NotifyPayload }>('/notify', { schema: { body: notifySchema } }, async (req, reply) => {
      const c = await store.read();
      const me = c && findMember(c, req.email);
      if (!c || !me) return reply.code(403).send({ error: 'forbidden' });
      const nameOf = (email: string) => findMember(c, email)?.name ?? email.split('@')[0]!;
      let content = formatNotify(req.body, me.name, nameOf, env.APP_URL);
      if (content.length > 2000) content = content.slice(0, 1999) + '…';
      try {
        if (!env.DISCORD_WEBHOOK_URL) throw new Error('webhook not configured');
        await deps.postDiscord(env.DISCORD_WEBHOOK_URL, { content, allowed_mentions: { parse: [] } });
      } catch {
        return reply.code(502).send({ error: 'discord_failed' });
      }
      return reply.code(204).send();
    });
  });

  return app;
}
