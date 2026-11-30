import { cleanup, render, screen } from '@solidjs/testing-library';
import type { CalEvent } from '../../domain/types';
import MemberBar from './MemberBar';

afterEach(cleanup);

const day = new Date('2026-12-12T00:00:00+09:00');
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

test('MemberBar: 4区分を線で区切った1本の横長の長方形。busy=メンバー色、partial=メンバー色の薄塗り、free=白、group=#e5484d', () => {
  const events = [
    ev('2026-12-12T06:00:00+09:00', '2026-12-12T11:00:00+09:00'), // 朝 busy
    ev('2026-12-12T12:00:00+09:00', '2026-12-12T13:00:00+09:00'), // 昼 partial
    ev('2026-12-12T19:00:00+09:00', '2026-12-12T23:00:00+09:00', { group: true }), // 夜 group
  ];
  render(() => <MemberBar name="自分" color="#4f7cff" events={events} day={day} error={false} />);

  const bar = screen.getByRole('img');
  expect(bar.getAttribute('aria-label')).toBe('自分：朝 予定あり・昼 一部空き・夕 空き・夜 全体の予定');
  expect(screen.getByText('自')).toBeTruthy(); // 左に頭文字

  const rect = bar.querySelector('.member-bar__rect')!;
  const segs = Array.from(rect.querySelectorAll<HTMLElement>('[data-state]'));
  expect(segs).toHaveLength(4); // 1本の長方形の中に4区分
  expect(segs.map((s) => s.dataset.state)).toEqual(['busy', 'partial', 'free', 'group']);
  expect(segs.map((s) => s.dataset.slot)).toEqual(['morning', 'noon', 'evening', 'night']);
  expect(segs.map((s) => s.style.backgroundColor)).toEqual([
    'rgb(79, 124, 255)',
    'rgba(79, 124, 255, 0.3)',
    'rgb(255, 255, 255)',
    'rgb(229, 72, 77)',
  ]);
});

test('MemberBar: error のメンバーは斜線で「読み込めない」と分かる', () => {
  render(() => <MemberBar name="B" color="#2fb67c" events={[]} day={day} error />);
  const bar = screen.getByRole('img');
  expect(bar.getAttribute('aria-label')).toBe('B：読み込めません');
  const rect = bar.querySelector('.member-bar__rect')!;
  expect(rect.classList.contains('member-bar__rect--error')).toBe(true); // 斜線は CSS（styles）で塗る
  expect(rect.querySelectorAll('[data-state]')).toHaveLength(0); // 空き（白）と見分けがつくよう区分は描かない
});
