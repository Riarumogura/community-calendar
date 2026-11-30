import { expect, test } from 'vitest';
import { createVerifier } from '../src/auth.js';

const client = (info: object | Error) => ({
  getTokenInfo: async () => { if (info instanceof Error) throw info; return info as any; },
});

test('aud が一致しメール確認済みなら email を返す', async () => {
  const v = createVerifier('cid', client({ aud: 'cid', email: 'a@example.com', email_verified: true }));
  expect(await v('t')).toEqual({ email: 'a@example.com' });
});

test.each([true, 'true'])('email_verified=%j は通る（tokeninfo は文字列で返す）', async (v) => {
  const ok = createVerifier('cid', client({ aud: 'cid', email: 'a@example.com', email_verified: v }));
  expect(await ok('t')).toEqual({ email: 'a@example.com' });
});

test.each([
  ['文字列 false', { aud: 'cid', email: 'a@example.com', email_verified: 'false' }],
  ['aud 違い', { aud: 'other', email: 'a@example.com', email_verified: true }],
  ['未確認メール', { aud: 'cid', email: 'a@example.com', email_verified: false }],
  ['メール無し', { aud: 'cid', email_verified: true }],
  ['Google が拒否', new Error('invalid')],
])('%s は拒否', async (_n, info) => {
  await expect(createVerifier('cid', client(info as any))('t')).rejects.toThrow();
});
