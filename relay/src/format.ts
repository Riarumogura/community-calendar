import type { GroupEventSummary, NotifyPayload } from '@community-calendar/shared';

const WEEKDAYS = '日月火水木金土';
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

// 端末・サーバーのタイムゾーンに依らず、常に日本時間（UTC+9）で整形する。
const jst = (iso: string) => new Date(new Date(iso).getTime() + JST_OFFSET_MS);
const dateText = (iso: string) => {
  const d = jst(iso);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()]})`;
};
const hm = (iso: string) => {
  const d = jst(iso);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const range = (e: GroupEventSummary) => `${hm(e.start)}–${hm(e.end)}`;
const dateRange = (e: GroupEventSummary) => `${dateText(e.start)} ${range(e)}`;

export function formatNotify(
  p: NotifyPayload,
  actorName: string,
  nameOf: (email: string) => string,
  appUrl: string,
): string {
  if (p.kind === 'created') {
    const names = p.event.attendeeEmails.map(nameOf).join('・');
    return `📅 ${actorName}さんが全体の予定を作成しました｜${p.event.title}｜${dateRange(p.event)}｜参加: ${names}｜${appUrl}`;
  }
  if (p.kind === 'deleted') {
    return `🗑️ ${actorName}さんが全体の予定を削除しました｜${p.event.title}｜${dateRange(p.event)}`;
  }
  const { before, after } = p;
  const parts = [`✏️ ${actorName}さんが全体の予定を変更しました`, after.title, dateText(after.start)];
  if (before.title !== after.title) parts.push(`タイトル: ${before.title} → ${after.title}`);
  const sameDate = dateText(before.start) === dateText(after.start);
  if (range(before) !== range(after) || !sameDate) {
    parts.push(sameDate
      ? `時刻: ${range(before)} → ${range(after)}`
      : `時刻: ${dateRange(before)} → ${dateRange(after)}`);
  }
  const was = new Set(before.attendeeEmails);
  const now = new Set(after.attendeeEmails);
  const added = after.attendeeEmails.filter((e) => !was.has(e)).map(nameOf);
  const removed = before.attendeeEmails.filter((e) => !now.has(e)).map(nameOf);
  if (added.length || removed.length) {
    const seg: string[] = [];
    if (added.length) seg.push(`＋${added.join('・')}`);
    if (removed.length) seg.push(`−${removed.join('・')}`);
    parts.push(`参加: ${seg.join(' ')}`);
  }
  parts.push(appUrl);
  return parts.join('｜');
}
