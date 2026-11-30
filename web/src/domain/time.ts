import { TZDate } from '@date-fns/tz';

export const TZ = 'Asia/Tokyo';

/** TZDate を通常の Date（同じ瞬間）にする */
const plain = (d: Date): Date => new Date(d.getTime());

/** その瞬間が属する JST の日の 0:00 */
export function jstDayStart(date: Date): Date {
  const t = new TZDate(date.getTime(), TZ);
  return plain(new TZDate(t.getFullYear(), t.getMonth(), t.getDate(), 0, 0, 0, 0, TZ));
}

/** JST の day の日付で hour 時（24 なら翌日 0 時）の瞬間 */
export function jstAt(day: Date, hour: number): Date {
  const t = new TZDate(day.getTime(), TZ);
  return plain(new TZDate(t.getFullYear(), t.getMonth(), t.getDate(), hour, 0, 0, 0, TZ));
}

/** JST の日付キー（例 '2026-12-12'） */
export function jstDateKey(date: Date): string {
  const t = new TZDate(date.getTime(), TZ);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

/** 日曜始まりの月表示用の日一覧（month は 1–12）。各要素は JST 0:00。35 または 42 日 */
export function monthGrid(year: number, month: number): Date[] {
  const first = new TZDate(year, month - 1, 1, 0, 0, 0, 0, TZ);
  const daysInMonth = new TZDate(year, month, 0, 0, 0, 0, 0, TZ).getDate();
  const lead = first.getDay();
  const weeks = Math.max(5, Math.ceil((lead + daysInMonth) / 7));
  const out: Date[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    out.push(plain(new TZDate(year, month - 1, 1 - lead + i, 0, 0, 0, 0, TZ)));
  }
  return out;
}
