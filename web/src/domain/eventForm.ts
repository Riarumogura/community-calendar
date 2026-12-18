import { TZDate } from '@date-fns/tz';
import type { CalEvent } from './types';
import type { GroupEvent } from './normalize';
import { TZ, jstDateKey } from './time';

export type EventDraft = {
  title: string;
  startDate: string; // 'YYYY-MM-DD'
  startTime: string; // 'HH:mm'
  endDate: string;
  endTime: string;
  attendeeEmails: string[];
};

/** 全員選択中なら []、それ以外は全員 */
export function toggleAll(selected: string[], all: string[]): string[] {
  return all.length > 0 && all.every((e) => selected.includes(e)) ? [] : [...all];
}

/** 下書きの日付・時刻を JST の瞬間にする。解釈できなければ null */
function parseJst(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00+09:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 下書きの開始・終了の瞬間。入力の途中などで解釈できなければ null */
export function draftRange(d: EventDraft): { start: Date; end: Date } | null {
  const start = parseJst(d.startDate, d.startTime);
  const end = parseJst(d.endDate, d.endTime);
  return start && end ? { start, end } : null;
}

/** 開始日を prevStart から nextStart に変えたときの終了日（同じ日数だけ動かす）。終了日が空なら開始日に合わせる */
export function shiftEndDate(prevStart: string, nextStart: string, endDate: string): string {
  const utc = (date: string) => new Date(`${date}T00:00:00Z`).getTime();
  const t = new Date(utc(endDate) + utc(nextStart) - utc(prevStart));
  return Number.isNaN(t.getTime()) ? nextStart : t.toISOString().slice(0, 10);
}

export function validateDraft(d: EventDraft): { ok: true } | { ok: false; reason: 'title' | 'time' | 'attendees' } {
  if (d.title.trim() === '') return { ok: false, reason: 'title' };
  const r = draftRange(d);
  if (!r || r.end.getTime() <= r.start.getTime()) return { ok: false, reason: 'time' };
  if (d.attendeeEmails.length === 0) return { ok: false, reason: 'attendees' };
  return { ok: true };
}

/** 下書きの時間帯に重なる busy な予定を持つ参加者（d.attendeeEmails の順） */
export function busyAttendees(
  d: EventDraft,
  eventsByEmail: Record<string, CalEvent[]>,
  excludeICalUID?: string,
): string[] {
  const r = draftRange(d);
  if (!r) return [];
  return d.attendeeEmails.filter((email) =>
    (eventsByEmail[email] ?? []).some(
      (e) =>
        e.busy &&
        !e.declined &&
        e.iCalUID !== excludeICalUID &&
        e.start.getTime() < r.end.getTime() &&
        e.end.getTime() > r.start.getTime(),
    ),
  );
}

export function isEnded(e: GroupEvent, now: Date): boolean {
  return now.getTime() >= e.end.getTime();
}

function jstHm(date: Date): string {
  const t = new TZDate(date.getTime(), TZ);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(t.getHours())}:${p(t.getMinutes())}`;
}

export function draftFromGroupEvent(e: GroupEvent): EventDraft {
  return {
    title: e.title,
    startDate: jstDateKey(e.start),
    startTime: jstHm(e.start),
    endDate: jstDateKey(e.end),
    endTime: jstHm(e.end),
    attendeeEmails: e.attendees.map((a) => a.email),
  };
}
