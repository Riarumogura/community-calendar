import { OAuth2Client } from 'google-auth-library';

export type VerifyAccessToken = (token: string) => Promise<{ email: string }>;
type TokenInfoClient = { getTokenInfo(token: string): Promise<{ aud?: string; email?: string; email_verified?: boolean | string }> };

export function createVerifier(clientId: string, client: TokenInfoClient = new OAuth2Client()): VerifyAccessToken {
  return async (token) => {
    const info = await client.getTokenInfo(token);
    if (info.aud !== clientId) throw new Error('aud mismatch');
    if (!info.email || (info.email_verified !== true && info.email_verified !== 'true')) throw new Error('email not verified');
    return { email: info.email };
  };
}

export const verifyAccessToken = (token: string) => {
  const id = process.env.GOOGLE_CLIENT_ID;
  if (!id) throw new Error('GOOGLE_CLIENT_ID is not set');
  return createVerifier(id)(token);
};
