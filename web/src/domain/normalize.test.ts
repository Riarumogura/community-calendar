import { describe, expect, test } from 'vitest';
import {
  eventsForMember,
  GROUP_CALENDAR_ID,
  toCalEvent,
  toGroupEvent,
  type GApiEvent,
  type GroupEvent,
} from './normalize';
import type { CalEvent } from './types';

const g = (p: Partial<GApiEvent> = {}): GApiEvent => ({
  id: 'e1',
  iCalUID: 'u1@example.com',
  etag: '"1"',
  start: { dateTime: '2026-12-12T19:00:00+09:00' },
  end: { dateTime: '2026-12-12T21:00:00+09:00' },
  ...p,
});

const cal = (p: Partial<CalEvent> = {}): CalEvent => ({
  id: 'o1',
  iCalUID: 'u1@example.com',
  calendarId: 'primary',
  title: 'own',
  start: new Date('2026-12-12T10:00:00Z'),
  end: new Date('2026-12-12T12:00:00Z'),
  allDay: false,
  busy: true,
  declined: false,
  group: false,
  ...p,
});

const grp = (p: Partial<GroupEvent> = {}): GroupEvent => ({
  id: 'ge1',
  iCalUID: 'u1@example.com',
  etag: '"1"',
  title: '全体会',
  start: new Date('2026-12-12T10:00:00Z'),
  end: new Date('2026-12-12T12:00:00Z'),
  attendees: [{ email: 'a@example.com', response: 'accepted' }],
  creatorEmail: 'c@example.com',
  updatedBy: null,
  updated: new Date('2026-12-01T00:00:00Z'),
  ...p,
});

describe('toCalEvent', () => {
  test('時刻指定の予定（+09:00）', () => {
    const e = toCalEvent(g({ summary: '会議' }), 'primary', { group: false })!;
    expect(e.start).toBeInstanceOf(Date);
    expect(e.start.toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(e.end.toISOString()).toBe('2026-12-12T12:00:00.000Z');
    expect(e.allDay).toBe(false);
    expect(e.busy).toBe(true);
    expect(e.title).toBe('会議');
    expect(e.calendarId).toBe('primary');
    expect(e.id).toBe('e1');
    expect(e.iCalUID).toBe('u1@example.com');
  });

  test('UTC（+00:00）で書かれた予定も同じ瞬間を表す', () =>
    expect(toCalEvent(g({ start:{dateTime:'2026-12-12T10:00:00Z'}, end:{dateTime:'2026-12-12T14:00:00Z'} }),'c',{group:false})!.start.toISOString()).toBe('2026-12-12T10:00:00.000Z'));

  test('終日の予定は date から JST の 0 時を作り allDay:true', () => {
    const e = toCalEvent(g({ start: { date: '2026-12-12' }, end: { date: '2026-12-13' } }), 'c', { group: false })!;
    expect(e.allDay).toBe(true);
    expect(e.start.toISOString()).toBe('2026-12-11T15:00:00.000Z');
    expect(e.end.toISOString()).toBe('2026-12-12T15:00:00.000Z');
  });

  test('summary が無い（非公開）→ title は null', () => {
    expect(toCalEvent(g(), 'c', { group: false })!.title).toBeNull();
  });

  test('transparency: transparent → busy:false', () => {
    expect(toCalEvent(g({ transparency: 'transparent' }), 'c', { group: false })!.busy).toBe(false);
  });

  test('本人（selfEmail か self:true）が declined → declined:true', () => {
    const byFlag = g({ attendees: [{ email: 'x@example.com', self: true, responseStatus: 'declined' }] });
    expect(toCalEvent(byFlag, 'c', { group: false })!.declined).toBe(true);
    const byEmail = g({ attendees: [{ email: 'A@Example.com', responseStatus: 'declined' }] });
    expect(toCalEvent(byEmail, 'c', { group: false, selfEmail: 'a@example.com' })!.declined).toBe(true);
    const other = g({ attendees: [{ email: 'b@example.com', responseStatus: 'declined' }] });
    expect(toCalEvent(other, 'c', { group: false, selfEmail: 'a@example.com' })!.declined).toBe(false);
    const accepted = g({ attendees: [{ email: 'a@example.com', self: true, responseStatus: 'accepted' }] });
    expect(toCalEvent(accepted, 'c', { group: false })!.declined).toBe(false);
  });

  test('status: cancelled → null', () => {
    expect(toCalEvent(g({ status: 'cancelled' }), 'c', { group: false })).toBeNull();
  });

  test('group オプションが引き継がれる', () => {
    expect(toCalEvent(g(), 'c', { group: true })!.group).toBe(true);
  });
});

describe('toGroupEvent', () => {
  test('toGroupEvent: 作成者は creator.email、更新者は extendedProperties.shared.ccUpdatedBy（無ければ null）', () => {
    const full = toGroupEvent(
      g({
        summary: '全体会',
        creator: { email: 'c@example.com' },
        updated: '2026-12-01T00:00:00.000Z',
        extendedProperties: { shared: { ccUpdatedBy: 'u@example.com' } },
        attendees: [{ email: 'a@example.com', responseStatus: 'accepted' }, { email: 'b@example.com' }],
      }),
    );
    expect(full.creatorEmail).toBe('c@example.com');
    expect(full.updatedBy).toBe('u@example.com');
    expect(full.title).toBe('全体会');
    expect(full.updated.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(full.attendees).toEqual([
      { email: 'a@example.com', response: 'accepted' },
      { email: 'b@example.com', response: 'needsAction' },
    ]);
    const bare = toGroupEvent(g());
    expect(bare.updatedBy).toBeNull();
    expect(bare.creatorEmail).toBe('');
    expect(bare.title).toBe('');
    expect(bare.attendees).toEqual([]);
    expect(bare.updated.getTime()).toBe(0);
  });
});

describe('eventsForMember', () => {
  test('eventsForMember: 自分のカレンダーにある全体の予定の招待コピー（同じ iCalUID）は落とし、共有カレンダー側の1件を group:true で入れる', () => {
    const other = cal({ id: 'o2', iCalUID: 'other@example.com' });
    const out = eventsForMember([cal(), other], [grp()], 'a@example.com');
    expect(out).toHaveLength(2);
    expect(out.find((e) => e.id === 'o1')).toBeUndefined();
    expect(out).toContain(other);
    const ge = out.find((e) => e.id === 'ge1')!;
    expect(ge).toMatchObject({
      iCalUID: 'u1@example.com',
      title: '全体会',
      calendarId: GROUP_CALENDAR_ID,
      allDay: false,
      busy: true,
      group: true,
      declined: false,
    });
    expect(ge.start.toISOString()).toBe('2026-12-12T10:00:00.000Z');
    expect(ge.end.toISOString()).toBe('2026-12-12T12:00:00.000Z');
  });

  test('eventsForMember: その人が参加者にいない全体の予定は入れない／「いいえ」なら declined:true で入れる', () => {
    const notIn = grp({ id: 'ge2', iCalUID: 'u2@example.com', attendees: [{ email: 'b@example.com', response: 'accepted' }] });
    const declined = grp({ id: 'ge3', iCalUID: 'u3@example.com', attendees: [{ email: 'A@Example.com', response: 'declined' }] });
    const out = eventsForMember([], [notIn, declined], 'a@example.com');
    expect(out.map((e) => e.id)).toEqual(['ge3']);
    expect(out[0].declined).toBe(true);
  });

  test('eventsForMember: 参加していなくても同じ iCalUID の招待コピーは落とす（作成者は暗黙の参加者ではない）', () => {
    const notIn = grp({ attendees: [{ email: 'b@example.com', response: 'accepted' }], creatorEmail: 'a@example.com' });
    expect(eventsForMember([cal()], [notIn], 'a@example.com')).toEqual([]);
  });
});
