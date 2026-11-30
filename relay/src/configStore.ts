import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommunityConfig } from '@community-calendar/shared';

export type ConfigStore = {
  read(): Promise<CommunityConfig | null>;
  write(c: CommunityConfig): Promise<void>;
  /** read + fn + write を直列チェーンの中で行う。fn が null を返したら書かない。 */
  update(fn: (c: CommunityConfig | null) => CommunityConfig | null | Promise<CommunityConfig | null>): Promise<CommunityConfig | null>;
};

export function createConfigStore(dir: string): ConfigStore {
  const file = join(dir, 'config.json');
  let chain: Promise<unknown> = Promise.resolve();
  let seq = 0;

  const writeOnce = async (c: CommunityConfig) => {
    await mkdir(dir, { recursive: true });
    const tmp = join(dir, `.config.${process.pid}.${seq++}.tmp`);
    await writeFile(tmp, JSON.stringify(c, null, 2), { mode: 0o600 });
    await rename(tmp, file);
  };

  const readOnce = async (): Promise<CommunityConfig | null> => {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as CommunityConfig;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
  };
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const next = chain.then(job);
    chain = next.catch(() => undefined); // 1 回の失敗で後続を止めない
    return next;
  };

  return {
    read: readOnce,
    write: (c) => enqueue(() => writeOnce(c)),
    update: (fn) => enqueue(async () => {
      const next = await fn(await readOnce());
      if (next) await writeOnce(next);
      return next;
    }),
  };
}
