import { describe, expect, test } from 'vitest';
import { jstAt, jstDateKey, jstDayStart, monthGrid } from './time';

describe('time', () => {
  test('jstDayStart は JST 0:00 を返す', () => {
    expect(jstDayStart(new Date('2026-12-12T15:30:00Z')).toISOString()).toBe('2026-12-12T15:00:00.000Z');
    expect(jstDayStart(new Date('2026-12-12T14:59:00Z')).toISOString()).toBe('2026-12-11T15:00:00.000Z');
  });
  test('jstAt は JST の指定時刻を返す（24 は翌日 0 時）', () => {
    const day = new Date('2026-12-12T03:00:00+09:00');
    expect(jstAt(day, 6).toISOString()).toBe('2026-12-11T21:00:00.000Z');
    expect(jstAt(day, 24).toISOString()).toBe('2026-12-12T15:00:00.000Z');
  });
  test('jstDateKey は JST の日付', () => {
    expect(jstDateKey(new Date('2026-12-12T15:30:00Z'))).toBe('2026-12-13');
    expect(jstDateKey(new Date('2026-12-12T14:59:00Z'))).toBe('2026-12-12');
  });
  test('monthGrid 2026-12 は日曜始まりで 35 日', () => {
    const g = monthGrid(2026, 12);
    expect(g).toHaveLength(35);
    expect(jstDateKey(g[0])).toBe('2026-11-29');
    expect(jstDateKey(g[34])).toBe('2027-01-02');
  });
  test('monthGrid 2026-02（日曜始まりの28日）は翌週を足して 35 日', () => {
    const g = monthGrid(2026, 2);
    expect(g).toHaveLength(35);
    expect(jstDateKey(g[0])).toBe('2026-02-01');
    expect(jstDateKey(g[34])).toBe('2026-03-07');
  });
  test('monthGrid 2026-08 は 6 週で 42 日', () => {
    const g = monthGrid(2026, 8);
    expect(g).toHaveLength(42);
    expect(jstDateKey(g[0])).toBe('2026-07-26');
    expect(jstDateKey(g[41])).toBe('2026-09-05');
  });
  test('monthGrid の各要素は JST 0:00 で先頭は日曜', () => {
    for (const [y, m] of [[2026, 12], [2026, 2], [2026, 8], [2027, 1]]) {
      const g = monthGrid(y, m);
      expect(new Date(g[0].getTime() + 9 * 3600e3).getUTCDay()).toBe(0);
      for (const d of g) expect(jstDayStart(d).getTime()).toBe(d.getTime());
    }
  });
});
