import { readEnv } from './env';

test('必要な設定値がそろっていれば読み込める', () => {
  expect(readEnv({ VITE_GOOGLE_CLIENT_ID: 'id', VITE_RELAY_URL: 'https://r', VITE_APP_URL: 'https://a' }))
    .toEqual({ googleClientId: 'id', relayUrl: 'https://r', appUrl: 'https://a' });
});
test('設定値が欠けていたら、欠けている名前を含む例外', () => {
  expect(() => readEnv({ VITE_GOOGLE_CLIENT_ID: 'id', VITE_APP_URL: 'https://a' })).toThrow('VITE_RELAY_URL');
});
