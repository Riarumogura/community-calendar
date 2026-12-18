import type { CommunityConfig } from '@community-calendar/shared';
import { applyConfig, config } from './session';

const c: CommunityConfig = {
  name: 't', ownerEmail: 'o@example.com', communityCalendarId: 'g', groupColor: '#e5484d',
  createdAt: '2026-01-01T00:00:00.000Z',
  members: [{ email: 'o@example.com', name: 'o', color: '#4f7cff', calendarIds: [] }],
};

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test('applyConfig は config を更新し、cc.config.v1 の控えも書く', () => {
  applyConfig(c);
  expect(config()).toEqual(c);
  expect(JSON.parse(localStorage.getItem('cc.config.v1')!)).toEqual(c);
});

test('applyConfig は控えの書き込みに失敗しても config は更新する', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  expect(() => applyConfig({ ...c, name: 'n2' })).not.toThrow();
  expect(config()!.name).toBe('n2');
});
