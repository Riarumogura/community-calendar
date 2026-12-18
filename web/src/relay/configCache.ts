import type { CommunityConfig } from '@community-calendar/shared';
import { RelayUnreachableError, type ConfigResult, type RelayClient } from './client';

const KEY = 'cc.config.v1';

function readCache(storage: Storage | undefined): CommunityConfig | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY);
    return raw ? (JSON.parse(raw) as CommunityConfig) : null;
  } catch {
    return null; // 壊れた控えは無いものとして扱う
  }
}

/** 中継の応答で設定が変わったとき、控えも更新する（オフライン起動で古い役割が出ないように）。書き込み失敗は無視 */
export function writeConfigCache(storage: Storage | undefined, config: CommunityConfig): void {
  try {
    storage?.setItem(KEY, JSON.stringify(config));
  } catch { /* 控えの書き込み失敗は無視 */ }
}

/** 中継から設定を取り、控えを更新する。中継に届かないときだけ控えを返す。storage が使えない端末では控えなし */
export async function loadConfigWithCache(
  client: Pick<RelayClient, 'getConfig'>,
  storage: Storage | undefined,
): Promise<{ result: ConfigResult; fromCache: boolean }> {
  try {
    const result = await client.getConfig();
    try {
      if (result.status === 'ok') storage?.setItem(KEY, JSON.stringify(result.config));
      else storage?.removeItem(KEY);
    } catch { /* 控えの書き込み失敗は無視 */ }
    return { result, fromCache: false };
  } catch (e) {
    if (e instanceof RelayUnreachableError) {
      const config = readCache(storage);
      if (config) return { result: { status: 'ok', config }, fromCache: true };
    }
    throw e;
  }
}
