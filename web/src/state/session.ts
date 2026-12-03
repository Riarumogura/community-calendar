import { createSignal } from 'solid-js';
import type { CommunityConfig } from '@community-calendar/shared';
import { env } from '../env';
import { createAuth, GOOGLE_SCOPES, localStorageHint, type GisLike, type Session } from '../google/auth';
import { createCalendarApi } from '../google/calendar';
import { createRelayClient, type ConfigResult } from '../relay/client';
import { writeConfigCache } from '../relay/configCache';

export type Route = 'signin' | 'create' | 'join' | 'notMember' | 'home';

/** 起動時の振り分け。r は中継から読んだ設定の結果（読み込み中は呼ばない） */
export function decideRoute(s: Session | null, r: ConfigResult | null): Route {
  if (!s || !r) return 'signin';
  if (r.status === 'none') return 'create';
  if (r.status === 'forbidden') return 'notMember';
  const email = s.email.toLowerCase();
  const me = r.config.members.find((m) => m.email.toLowerCase() === email);
  if (!me) return 'notMember';
  return me.calendarIds.length === 0 ? 'join' : 'home';
}

/** GIS のスクリプトは非同期で読み込まれるので、使う瞬間に window.google を見る */
const lazyGis: GisLike = {
  initTokenClient(config) {
    const oauth2 = (window as { google?: { accounts?: { oauth2?: GisLike } } }).google?.accounts?.oauth2;
    if (!oauth2) throw new Error('gis_not_loaded');
    return oauth2.initTokenClient(config);
  },
};

export const [session, setSession] = createSignal<Session | null>(null);
export const [config, setConfig] = createSignal<CommunityConfig | null>(null);
export const [configResult, setConfigResult] = createSignal<ConfigResult | null>(null);
export const [fromCache, setFromCache] = createSignal(false);
/** ［別のアカウントでログイン］の後、次のログインで Google にアカウントを選ばせる */
export const [forceAccountSelect, setForceAccountSelect] = createSignal(false);

/** localStorage は参照しただけで例外を投げる端末がある（Cookie を無効にした Safari など）。使えなければ undefined */
export function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
const hintStorage = safeStorage();

/** 中継の変更応答を設定に反映し、オフライン起動用の控えも更新する */
export function applyConfig(c: CommunityConfig): void {
  setConfig(c);
  writeConfigCache(safeStorage(), c);
}

export const auth = createAuth({
  clientId: env.googleClientId,
  scopes: GOOGLE_SCOPES,
  gis: lazyGis,
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
  hint: hintStorage && localStorageHint(hintStorage),
});

const token = () => session()?.accessToken ?? '';
export const calendarApi = createCalendarApi(token);
export const relay = createRelayClient(env.relayUrl, token);

/** ログアウト・トークン切れのときに状態を空に戻す */
export function clearSession(): void {
  auth.signOut();
  setSession(null);
  setConfig(null);
  setConfigResult(null);
  setFromCache(false);
}
