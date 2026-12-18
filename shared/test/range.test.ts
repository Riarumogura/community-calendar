import { expect, test } from 'vitest';
import { dateText, formatRange, formatRangeChange, spansDays } from '../src/range';

const D = (s: string) => new Date(`${s}:00+09:00`);

test('dateText: JST の M/D(曜)', () => {
  expect(dateText(new Date('2026-12-31T15:00:00Z'))).toBe('1/1(金)');
});

test('formatRange: 同じ日なら日付は1つ。withDate=false なら時刻だけ', () => {
  expect(formatRange(D('2026-12-26T13:00'), D('2026-12-26T17:00'))).toBe('12/26(土) 13:00–17:00');
  expect(formatRange(D('2026-12-26T13:00'), D('2026-12-26T17:00'), false)).toBe('13:00–17:00');
});

test('formatRange: 日付をまたぐなら終了にも日付を付ける', () => {
  expect(formatRange(D('2026-12-19T22:00'), D('2026-12-20T02:00'))).toBe('12/19(土) 22:00–12/20(日) 02:00');
  expect(formatRange(D('2026-12-19T22:00'), D('2026-12-20T02:00'), false)).toBe('22:00–12/20(日) 02:00');
  expect(formatRange(D('2026-12-31T22:00'), D('2027-01-01T05:00'))).toBe('12/31(木) 22:00–1/1(金) 05:00');
});

test('翌日 0:00 ちょうどに終わる予定はまたがない扱いで 24:00。翌々日以降の 0:00 はまたぐ', () => {
  expect(spansDays(D('2026-12-31T22:00'), D('2027-01-01T00:00'))).toBe(false);
  expect(formatRange(D('2026-12-31T22:00'), D('2027-01-01T00:00'))).toBe('12/31(木) 22:00–24:00');
  expect(spansDays(D('2026-12-19T22:00'), D('2026-12-21T00:00'))).toBe(true);
  expect(formatRange(D('2026-12-19T22:00'), D('2026-12-21T00:00'))).toBe('12/19(土) 22:00–12/21(月) 00:00');
  // 開始と終了が同じ 0:00（Google 側で作れる長さ 0 の予定）
  expect(formatRange(D('2026-12-19T00:00'), D('2026-12-19T00:00'))).toBe('12/19(土) 00:00–00:00');
});

test('formatRangeChange: 開始日が同じで、どちらもまたがなければ時刻だけ。それ以外は両方に日付', () => {
  const r = (start: string, end: string) => ({ start: D(start), end: D(end) });
  const base = r('2026-12-26T13:00', '2026-12-26T17:00');
  expect(formatRangeChange(base, r('2026-12-26T14:00', '2026-12-26T18:00'))).toEqual({ from: '13:00–17:00', to: '14:00–18:00' });
  expect(formatRangeChange(base, r('2027-01-02T13:00', '2027-01-02T17:00'))).toEqual({
    from: '12/26(土) 13:00–17:00', to: '1/2(土) 13:00–17:00',
  });
  expect(formatRangeChange(base, r('2026-12-26T13:00', '2026-12-27T02:00'))).toEqual({
    from: '12/26(土) 13:00–17:00', to: '12/26(土) 13:00–12/27(日) 02:00',
  });
});
