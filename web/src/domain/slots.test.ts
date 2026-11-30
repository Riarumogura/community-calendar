import { describe, expect, test } from 'vitest';
import { classifyDay } from './slots';
import type { CalEvent } from './types';

const D = (date: string) => new Date(`${date}T00:00:00+09:00`);
let seq = 0;
const ev = (start: string, end: string, opts: Partial<CalEvent> = {}): CalEvent => ({
  id: `e${seq++}`,
  iCalUID: `u${seq}`,
  calendarId: 'c',
  title: 'x',
  start: new Date(start),
  end: new Date(end),
  allDay: false,
  busy: true,
  declined: false,
  group: false,
  ...opts,
});

describe('classifyDay', () => {
  test('予定なし → 4区分すべて free', () =>
    expect(classifyDay([], D('2026-12-12'))).toEqual(['free', 'free', 'free', 'free']));
  test('9–18 の仕事 → 朝 partial（6–9 が3時間空き）, 昼 busy, 夕 partial（18–19 が1時間空き）, 夜 free', () =>
    expect(classifyDay([ev('2026-12-14T09:00+09:00', '2026-12-14T18:00+09:00')], D('2026-12-14'))).toEqual([
      'partial', 'busy', 'partial', 'free',
    ]));
  test('続けて空いているのが59分だけなら busy', () =>
    expect(classifyDay([ev('2026-12-14T16:00+09:00', '2026-12-14T18:01+09:00')], D('2026-12-14'))[2]).toBe('busy'));
  test('ちょうど60分続けて空いていれば partial', () =>
    expect(classifyDay([ev('2026-12-14T16:00+09:00', '2026-12-14T18:00+09:00')], D('2026-12-14'))[2]).toBe('partial'));
  test('transparent（空き時間表示）の予定は数えない', () =>
    expect(classifyDay([ev('2026-12-14T09:00+09:00', '2026-12-14T18:00+09:00', { busy: false })], D('2026-12-14'))).toEqual([
      'free', 'free', 'free', 'free',
    ]));
  test('「いいえ」と返事した招待は数えない', () =>
    expect(classifyDay([ev('2026-12-14T09:00+09:00', '2026-12-14T18:00+09:00', { declined: true })], D('2026-12-14'))).toEqual([
      'free', 'free', 'free', 'free',
    ]));
  test('全体の予定がある区分は、一部空きでも group', () =>
    expect(classifyDay([ev('2026-12-14T19:00+09:00', '2026-12-14T23:00+09:00', { group: true })], D('2026-12-14'))[3]).toBe('group'));
  test('「いいえ」と返事した全体の予定は group にしない', () =>
    expect(
      classifyDay([ev('2026-12-14T19:00+09:00', '2026-12-14T23:00+09:00', { group: true, declined: true })], D('2026-12-14'))[3],
    ).toBe('free'));
  test('予定ありの終日予定 → 4区分すべて busy', () =>
    expect(
      classifyDay([ev('2026-12-14T00:00+09:00', '2026-12-15T00:00+09:00', { allDay: true })], D('2026-12-14')),
    ).toEqual(['busy', 'busy', 'busy', 'busy']));
  test('終日予定は Google の排他的な終了日の当日には及ばない', () =>
    expect(
      classifyDay([ev('2026-12-14T00:00+09:00', '2026-12-15T00:00+09:00', { allDay: true })], D('2026-12-15')),
    ).toEqual(['free', 'free', 'free', 'free']));
  test('空き時間表示の終日予定（誕生日）→ free のまま', () =>
    expect(
      classifyDay([ev('2026-12-14T00:00+09:00', '2026-12-15T00:00+09:00', { allDay: true, busy: false })], D('2026-12-14')),
    ).toEqual(['free', 'free', 'free', 'free']));
  test('日付をまたぐ 22:00–翌2:00 → その日の夜は partial（19–22 が空き）、翌日の4区分は free', () => {
    const e = ev('2026-12-14T22:00+09:00', '2026-12-15T02:00+09:00');
    expect(classifyDay([e], D('2026-12-14'))).toEqual(['free', 'free', 'free', 'partial']);
    expect(classifyDay([e], D('2026-12-15'))).toEqual(['free', 'free', 'free', 'free']);
  });
  test('0–6 時だけの予定は4区分に影響しない', () =>
    expect(classifyDay([ev('2026-12-14T00:00+09:00', '2026-12-14T06:00+09:00')], D('2026-12-14'))).toEqual([
      'free', 'free', 'free', 'free',
    ]));
});
