import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CommunityConfig } from '@community-calendar/shared';

export type ConfigStore = {
  read(): Promise<CommunityConfig | null>;
  write(c: CommunityConfig): Promise<void>;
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

  return {
    async read() {
      try {
        return JSON.parse(await readFile(file, 'utf8')) as CommunityConfig;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      }
    },
    write(c) {
      const next = chain.then(() => writeOnce(c));
      chain = next.catch(() => undefined); // 1 回の失敗で後続を止めない
      return next;
    },
  };
}
