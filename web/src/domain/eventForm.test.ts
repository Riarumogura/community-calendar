import { expect, test } from 'vitest';
import type { CalEvent } from './types';
import type { GroupEvent } from './normalize';
import { busyAttendees, draftFromGroupEvent, isEnded, toggleAll, validateDraft, type EventDraft } from './eventForm';

const draft = (o: Partial<EventDraft> = {}): EventDraft => ({
  title: '遊ぶ', date: '2026-12-26', startTime: '13:00', endTime: '17:00', attendeeEmails: ['a@example.com'], ...o,
});
const ev = (o: Partial<CalEvent>): CalEvent => ({
  id: 'x', iCalUID: 'u', calendarId: 'c', title: 't',
  start: new Date('2026-12-26T14:00:00+09:00'), end: new Date('2026-12-26T15:00:00+09:00'),
  allDay: false, busy: true, declined: false, group: false, ...o,
});

test('toggleAll: 一部選択 → 全員、全員選択 → 空', () => {
  const all = ['a', 'b'];
  expect(toggleAll(['a'], all)).toEqual(['a', 'b']);
  expect(toggleAll([], all)).toEqual(['a', 'b']);
  expect(toggleAll(['a', 'b'], all)).toEqual([]);
});

test('validateDraft: タイトル空 → title、終了が開始以前 → time、参加者0人 → attendees', () => {
  expect(validateDraft(draft())).toEqual({ ok: true });
  expect(validateDraft(draft({ title: '  ' }))).toEqual({ ok: false, reason: 'title' });
  expect(validateDraft(draft({ endTime: '13:00' }))).toEqual({ ok: false, reason: 'time' });
  expect(validateDraft(draft({ endTime: '12:00' }))).toEqual({ ok: false, reason: 'time' });
  expect(validateDraft(draft({ startTime: '' }))).toEqual({ ok: false, reason: 'time' });
  expect(validateDraft(draft({ attendeeEmails: [] }))).toEqual({ ok: false, reason: 'attendees' });
});

test('busyAttendees: 時間が重なる予定（busy かつ declined でない）がある人だけ。編集中の予定自身（excludeICalUID）は除く', () => {
  const d = draft({ attendeeEmails: ['a', 'b', 'c', 'd', 'e', 'f'] });
  const byEmail: Record<string, CalEvent[]> = {
    a: [ev({})], // 重なる
    b: [ev({ busy: false })],
    c: [ev({ declined: true })],
    d: [ev({ iCalUID: 'self' })], // 除外
    e: [ev({ start: new Date('2026-12-26T17:00:00+09:00'), end: new Date('2026-12-26T18:00:00+09:00') })], // 接するだけ
    f: [ev({ allDay: true, start: new Date('2026-12-26T00:00:00+09:00'), end: new Date('2026-12-27T00:00:00+09:00') })],
    g: [ev({})], // 参加者ではない
  };
  expect(busyAttendees(d, byEmail, 'self')).toEqual(['a', 'f']);
  expect(busyAttendees(draft({ attendeeEmails: ['zz'] }), byEmail)).toEqual([]);
});

const group = (): GroupEvent => ({
  id: 'g', iCalUID: 'gu', etag: 'e', title: '集まり',
  start: new Date('2026-12-26T13:00:00+09:00'), end: new Date('2026-12-26T17:30:00+09:00'),
  attendees: [{ email: 'a@example.com', response: 'accepted' }, { email: 'b@example.com', response: 'needsAction' }],
  creatorEmail: 'a@example.com', updatedBy: null, updated: new Date('2026-12-01T00:00:00Z'),
});

test('isEnded: 終了時刻を過ぎたら true', () => {
  const g = group();
  expect(isEnded(g, new Date('2026-12-26T17:29:59+09:00'))).toBe(false);
  expect(isEnded(g, new Date('2026-12-26T17:30:00+09:00'))).toBe(true);
});

test('draftFromGroupEvent: JST の日付・時刻と全参加者', () => {
  expect(draftFromGroupEvent(group())).toEqual({
    title: '集まり', date: '2026-12-26', startTime: '13:00', endTime: '17:30',
    attendeeEmails: ['a@example.com', 'b@example.com'],
  });
});
