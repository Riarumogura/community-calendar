// 日時の表示。端末・サーバーのタイムゾーンに依らず、常に日本時間（UTC+9）で書く
const WEEKDAYS = '日月火水木金土';
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

const jst = (d: Date) => new Date(d.getTime() + JST_OFFSET_MS);
/** JST の日の通し番号 */
const dayNumber = (d: Date) => Math.floor(jst(d).getTime() / DAY_MS);
const hm = (d: Date) => `${pad(jst(d).getUTCHours())}:${pad(jst(d).getUTCMinutes())}`;
/** 翌日の 0:00 ちょうどに終わる（その日の 24:00 と書ける） */
const endsAtMidnight = (start: Date, end: Date) => dayNumber(end) === dayNumber(start) + 1 && hm(end) === '00:00';

/** '12/12(土)' */
export function dateText(d: Date): string {
  const t = jst(d);
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()}(${WEEKDAYS[t.getUTCDay()]})`;
}

/** 日付をまたぐか。翌日の 0:00 ちょうどに終わる予定はまたがない扱い */
export function spansDays(start: Date, end: Date): boolean {
  return dayNumber(start) !== dayNumber(end) && !endsAtMidnight(start, end);
}

/** '12/12(土) 19:00–23:00'。またぐときは '12/19(土) 22:00–12/20(日) 02:00'。withDate=false なら開始の日付を省く */
export function formatRange(start: Date, end: Date, withDate = true): string {
  const from = withDate ? `${dateText(start)} ${hm(start)}` : hm(start);
  if (spansDays(start, end)) return `${from}–${dateText(end)} ${hm(end)}`;
  return `${from}–${endsAtMidnight(start, end) ? '24:00' : hm(end)}`;
}

type Range = { start: Date; end: Date };

/** 変更前と変更後の日時。開始日が同じで、どちらもまたがなければ時刻だけで書く */
export function formatRangeChange(before: Range, after: Range): { from: string; to: string } {
  const withDate =
    dayNumber(before.start) !== dayNumber(after.start) ||
    spansDays(before.start, before.end) ||
    spansDays(after.start, after.end);
  return { from: formatRange(before.start, before.end, withDate), to: formatRange(after.start, after.end, withDate) };
}
