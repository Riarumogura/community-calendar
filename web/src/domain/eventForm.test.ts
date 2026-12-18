import { expect, test } from 'vitest';
import type { CalEvent } from './types';
import type { GroupEvent } from './normalize';
import { busyAttendees, draftFromGroupEvent, isEnded, shiftEndDate, toggleAll, validateDraft, type EventDraft } from './eventForm';

const draft = (o: Partial<EventDraft> = {}): EventDraft => ({
  title: '遊ぶ', startDate: '2026-12-26', startTime: '13:00', endDate: '2026-12-26', endTime: '17:00', attendeeEmails: ['a@example.com'], ...o,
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
    title: '集まり', startDate: '2026-12-26', startTime: '13:00', endDate: '2026-12-26', endTime: '17:30',
    attendeeEmails: ['a@example.com', 'b@example.com'],
  });
});

test('validateDraft: 終了日が後なら、終了時刻が開始時刻より早くてもよい。終了日が前・空なら time', () => {
  expect(validateDraft(draft({ startTime: '22:00', endDate: '2026-12-27', endTime: '02:00' }))).toEqual({ ok: true });
  expect(validateDraft(draft({ endDate: '2026-12-25' }))).toEqual({ ok: false, reason: 'time' });
  expect(validateDraft(draft({ endDate: '' }))).toEqual({ ok: false, reason: 'time' });
});

test('busyAttendees: 日付をまたぐ予定は終了日まで判定する', () => {
  const nextDay = ev({ start: new Date('2026-12-27T01:00:00+09:00'), end: new Date('2026-12-27T03:00:00+09:00') });
  const d = draft({ startTime: '22:00', endDate: '2026-12-27', endTime: '02:00', attendeeEmails: ['a'] });
  expect(busyAttendees(d, { a: [nextDay] })).toEqual(['a']);
});

test('draftFromGroupEvent: 日付をまたぐ予定。翌日 0:00 に終わる予定は終了日が翌日', () => {
  const at = (start: string, end: string) =>
    draftFromGroupEvent({ ...group(), start: new Date(`${start}:00+09:00`), end: new Date(`${end}:00+09:00`) });
  expect(at('2026-12-31T22:00', '2027-01-01T02:00')).toMatchObject({
    startDate: '2026-12-31', startTime: '22:00', endDate: '2027-01-01', endTime: '02:00',
  });
  const midnight = at('2026-12-31T22:00', '2027-01-01T00:00');
  expect(midnight).toMatchObject({ endDate: '2027-01-01', endTime: '00:00' });
  expect(validateDraft(midnight)).toEqual({ ok: true });
});

test('shiftEndDate: 開始日と同じ日数だけ終了日を動かす（月・年またぎ、前へも）', () => {
  expect(shiftEndDate('2026-12-26', '2026-12-28', '2026-12-26')).toBe('2026-12-28');
  expect(shiftEndDate('2026-12-26', '2026-12-31', '2026-12-27')).toBe('2027-01-01');
  expect(shiftEndDate('2026-12-26', '2026-12-20', '2026-12-28')).toBe('2026-12-22');
  expect(shiftEndDate('2026-12-26', '2026-12-28', '')).toBe('2026-12-28'); // 終了日が空なら開始日に合わせる
});
