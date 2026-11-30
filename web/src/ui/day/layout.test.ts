import type { CalEvent } from '../../domain/types';
import { layoutColumn } from './layout';

const day = new Date('2026-12-12T00:00:00+09:00');
const ev = (id: string, start: string, end: string): CalEvent => ({
  id,
  iCalUID: `${id}@google.com`,
  calendarId: 'me@example.com',
  title: id,
  start: new Date(start),
  end: new Date(end),
  allDay: false,
  busy: true,
  declined: false,
  group: false,
});

describe('layoutColumn', () => {
  test('layoutColumn: 重ならない予定は lanes:1', () => {
    const r = layoutColumn(
      [ev('b', '2026-12-12T13:00:00+09:00', '2026-12-12T14:00:00+09:00'), ev('a', '2026-12-12T09:00:00+09:00', '2026-12-12T10:30:00+09:00')],
      day,
    );
    expect(r.map((x) => [x.event.id, x.top, x.height, x.lane, x.lanes])).toEqual([
      ['a', 540, 90, 0, 1],
      ['b', 780, 60, 0, 1],
    ]);
  });

  test('layoutColumn: 重なる2件は lane 0/1・lanes:2（接するだけなら重ならない）', () => {
    const r = layoutColumn(
      [
        ev('x', '2026-12-12T10:00:00+09:00', '2026-12-12T12:00:00+09:00'),
        ev('y', '2026-12-12T11:00:00+09:00', '2026-12-12T13:00:00+09:00'),
        ev('z', '2026-12-12T13:00:00+09:00', '2026-12-12T14:00:00+09:00'),
      ],
      day,
    );
    expect(r.map((x) => [x.event.id, x.lane, x.lanes])).toEqual([
      ['x', 0, 2],
      ['y', 1, 2],
      ['z', 0, 1],
    ]);
  });

  test('layoutColumn: 前日から続く予定は 0 時から、翌日へ続く予定は 24 時までで切る', () => {
    const r = layoutColumn(
      [
        ev('prev', '2026-12-11T22:00:00+09:00', '2026-12-12T02:00:00+09:00'),
        ev('next', '2026-12-12T23:00:00+09:00', '2026-12-13T03:00:00+09:00'),
        ev('out', '2026-12-13T01:00:00+09:00', '2026-12-13T02:00:00+09:00'),
        ev('before', '2026-12-11T01:00:00+09:00', '2026-12-12T00:00:00+09:00'),
      ],
      day,
    );
    expect(r.map((x) => [x.event.id, x.top, x.height])).toEqual([
      ['prev', 0, 120],
      ['next', 1380, 60],
    ]);
  });
});
