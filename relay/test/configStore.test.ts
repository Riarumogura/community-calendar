import { mkdtemp, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { CommunityConfig } from '@community-calendar/shared';
import { createConfigStore } from '../src/configStore.js';

const mk = (name: string): CommunityConfig => ({
  name, ownerEmail: 'owner@example.com', communityCalendarId: 'cal', groupColor: '#e5484d',
  members: [{ email: 'owner@example.com', name: 'O', color: '#4f7cff', calendarIds: ['primary'] }],
  createdAt: '2026-12-01T00:00:00Z',
});

test('無ければ null', async () => {
  const store = createConfigStore(await mkdtemp(join(tmpdir(), 'cc-')));
  expect(await store.read()).toBeNull();
});

test('書いた内容を読める（ディレクトリが無くても作る、0600）', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'cc-')), 'nested');
  const store = createConfigStore(dir);
  await store.write(mk('one'));
  expect(await store.read()).toEqual(mk('one'));
  expect((await stat(join(dir, 'config.json'))).mode & 0o777).toBe(0o600);
});

test('同時に複数回書いても壊れず、最後の書き込みが残り、一時ファイルも残らない', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-'));
  const store = createConfigStore(dir);
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.write(mk(`n${i}`))));
  expect((await store.read())?.name).toBe('n19');
  expect(await readdir(dir)).toEqual(['config.json']);
});

test('update: 同時に別メンバーの名前を変えても両方残る／null なら書かない', async () => {
  const store = createConfigStore(await mkdtemp(join(tmpdir(), 'cc-')));
  const base = mk('c');
  base.members.push({ email: 'b@example.com', name: 'B', color: '#2fb67c', calendarIds: [] });
  await store.write(base);
  const rename = (email: string, name: string) => store.update(async (c) => {
    await new Promise((r) => setTimeout(r, 5));
    return { ...c!, members: c!.members.map((m) => (m.email === email ? { ...m, name } : m)) };
  });
  await Promise.all([rename('owner@example.com', 'O2'), rename('b@example.com', 'B2')]);
  expect((await store.read())!.members.map((m) => m.name)).toEqual(['O2', 'B2']);
  expect(await store.update(() => null)).toBeNull();
  expect((await store.read())!.members.map((m) => m.name)).toEqual(['O2', 'B2']);
});
