export type DiscordBody = { content: string; allowed_mentions: { parse: [] } };
export type PostDiscord = (webhookUrl: string, body: DiscordBody) => Promise<void>;

// Webhook URL は秘密なので、エラーメッセージにも含めない。
export const postDiscord: PostDiscord = async (webhookUrl, body) => {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(new Error('discord responded with an error'), { status: res.status });
};
