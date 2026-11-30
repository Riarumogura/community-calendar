import { jstAt, jstDateKey } from './time';
import { SLOTS, type CalEvent, type SlotState } from './types';

const MIN_FREE_MS = 60 * 60 * 1000;

/** 1 人分・1 日分。SLOTS の順に 4 つの状態を返す */
export function classifyDay(events: CalEvent[], day: Date): SlotState[] {
  const counted = events.filter((e) => e.busy && !e.declined);
  const dayKey = jstDateKey(day);

  return SLOTS.map(({ startHour, endHour }) => {
    const slotStart = jstAt(day, startHour).getTime();
    const slotEnd = jstAt(day, endHour).getTime();
    const intervals: [number, number][] = [];
    let group = false;

    for (const e of counted) {
      let s: number;
      let t: number;
      if (e.allDay) {
        if (!(jstDateKey(e.start) <= dayKey && dayKey < jstDateKey(e.end))) continue;
        s = slotStart;
        t = slotEnd;
      } else {
        s = Math.max(e.start.getTime(), slotStart);
        t = Math.min(e.end.getTime(), slotEnd);
        if (s >= t) continue;
      }
      intervals.push([s, t]);
      if (e.group) group = true;
    }

    if (intervals.length === 0) return 'free';
    if (group) return 'group';

    intervals.sort((a, b) => a[0] - b[0]);
    let longest = 0;
    let cursor = slotStart;
    for (const [s, t] of intervals) {
      longest = Math.max(longest, s - cursor);
      cursor = Math.max(cursor, t);
    }
    longest = Math.max(longest, slotEnd - cursor);
    return longest >= MIN_FREE_MS ? 'partial' : 'busy';
  });
}
