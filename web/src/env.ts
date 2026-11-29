export type Env = { googleClientId: string; relayUrl: string; appUrl: string };

export function readEnv(raw: Record<string, string | undefined>): Env {
  const names = ['VITE_GOOGLE_CLIENT_ID', 'VITE_RELAY_URL', 'VITE_APP_URL'] as const;
  const missing = names.filter((n) => !raw[n]);
  if (missing.length > 0) {
    throw new Error(`設定値が未設定です: ${missing.join(', ')}`);
  }
  return {
    googleClientId: raw.VITE_GOOGLE_CLIENT_ID!,
    relayUrl: raw.VITE_RELAY_URL!,
    appUrl: raw.VITE_APP_URL!,
  };
}

export const env = readEnv(import.meta.env);
