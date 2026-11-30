import { expect, test } from 'vitest';
import type { Member } from '@community-calendar/shared';
import { assignColors, orderMembers } from './members';

const m = (email: string): Member => ({ email, name: email, color: '#000', calendarIds: [] });

test('orderMembers: 見ている本人が先頭、ほかは登録順', () => {
  const ms = [m('a@example.com'), m('b@example.com'), m('c@example.com')];
  expect(orderMembers(ms, 'B@example.com').map((x) => x.email)).toEqual(['b@example.com', 'a@example.com', 'c@example.com']);
  expect(orderMembers(ms, 'zzz@example.com').map((x) => x.email)).toEqual(['a@example.com', 'b@example.com', 'c@example.com']);
});

test('assignColors: 登録順に色を割り当てる', () => {
  expect(assignColors(['a', 'b', 'c', 'd', 'e'])).toEqual([
    { email: 'a', color: '#4f7cff' },
    { email: 'b', color: '#2fb67c' },
    { email: 'c', color: '#f2994a' },
    { email: 'd', color: '#c45ad8' },
    { email: 'e', color: '#4f7cff' },
  ]);
});
