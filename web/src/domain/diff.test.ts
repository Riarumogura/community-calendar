import { expect, test } from 'vitest';
import type { EventDraft } from './eventForm';
import { describeChanges, diffDraft } from './diff';

const base: EventDraft = { title: '遊ぶ', date: '2026-12-26', startTime: '13:00', endTime: '17:00', attendeeEmails: ['a@x', 'b@x'] };

test('diffDraft: 時刻・タイトル・追加・削除を検出。変わっていなければ []', () => {
  expect(diffDraft(base, { ...base, attendeeEmails: ['A@x', 'b@x'] })).toEqual([]);
  expect(diffDraft(base, {
    ...base, title: '飲む', startTime: '14:00', endTime: '18:00', attendeeEmails: ['b@x', 'c@x'],
  })).toEqual([
    { kind: 'title', from: '遊ぶ', to: '飲む' },
    { kind: 'time', from: '13:00–17:00', to: '14:00–18:00' },
    { kind: 'added', emails: ['c@x'] },
    { kind: 'removed', emails: ['a@x'] },
  ]);
  expect(diffDraft(base, { ...base, date: '2027-01-02' })).toEqual([
    { kind: 'time', from: '12/26(土) 13:00–17:00', to: '1/2(土) 13:00–17:00' },
  ]);
});

test('describeChanges の文言', () => expect(describeChanges([
  { kind: 'time', from: '13:00–17:00', to: '14:00–18:00' }, { kind: 'added', emails: ['me@x'] }, { kind: 'removed', emails: ['c@x'] },
], e => ({ 'me@x': '自分', 'c@x': 'C' } as any)[e])).toEqual([
  '時刻 13:00–17:00 → 14:00–18:00（参加者全員のカレンダーで変わります）',
  '自分の Google カレンダーに追加されます',
  'C の Google カレンダーから削除されます',
]));

test('describeChanges: タイトル変更と複数人', () => {
  expect(describeChanges([
    { kind: 'title', from: 'A', to: 'B' }, { kind: 'added', emails: ['a@x', 'b@x'] },
  ], (e) => e.toUpperCase())).toEqual([
    'タイトル 「A」 → 「B」',
    'A@X、B@X の Google カレンダーに追加されます',
  ]);
});
