import { buildApp } from './app.js';
import { verifyAccessToken } from './auth.js';
import { createConfigStore } from './configStore.js';
import { postDiscord } from './discord.js';

const required = ['GOOGLE_CLIENT_ID', 'OWNER_EMAIL', 'ALLOWED_ORIGIN', 'APP_URL', 'DATA_DIR'] as const;
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}

const app = buildApp({
  verify: verifyAccessToken,
  store: createConfigStore(process.env.DATA_DIR!),
  postDiscord,
  env: {
    OWNER_EMAIL: process.env.OWNER_EMAIL!,
    ALLOWED_ORIGIN: process.env.ALLOWED_ORIGIN!,
    APP_URL: process.env.APP_URL!,
    DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL || undefined,
  },
});

app.listen({ port: Number(process.env.PORT ?? 8787), host: '127.0.0.1' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
