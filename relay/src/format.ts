import { dateText, formatRange, spansDays, type GroupEventSummary, type NotifyPayload } from '@community-calendar/shared';

const dateRange = (e: GroupEventSummary) => formatRange(new Date(e.start), new Date(e.end));

// Discord の Markdown を無効化する（クライアント由来の文字列用）。固定の文言・URL には使わない。
const esc = (s: string) => s.replace(/[\\*_~`|>#[\]()<]/g, '\\$&').replace(/^-/gm, '\\-');

export function formatNotify(
  p: NotifyPayload,
  actorName: string,
  nameOf: (email: string) => string,
  appUrl: string,
): string {
  const actor = esc(actorName);
  const nm = (email: string) => esc(nameOf(email));
  if (p.kind === 'created') {
    const names = p.event.attendeeEmails.map(nm).join('・');
    return `📅 ${actor}さんが全体の予定を作成しました｜${esc(p.event.title)}｜${dateRange(p.event)}｜参加: ${names}｜${appUrl}`;
  }
  if (p.kind === 'deleted') {
    return `🗑️ ${actor}さんが全体の予定を削除しました｜${esc(p.event.title)}｜${dateRange(p.event)}`;
  }
  const { before, after } = p;
  const [bs, be, as, ae] = [before.start, before.end, after.start, after.end].map((iso) => new Date(iso));
  const parts = [`✏️ ${actor}さんが全体の予定を変更しました`, esc(after.title), dateText(as)];
  if (before.title !== after.title) parts.push(`タイトル: ${esc(before.title)} → ${esc(after.title)}`);
  if (bs.getTime() !== as.getTime() || be.getTime() !== ae.getTime()) {
    const withDate = dateText(bs) !== dateText(as) || spansDays(bs, be) || spansDays(as, ae);
    parts.push(`時刻: ${formatRange(bs, be, withDate)} → ${formatRange(as, ae, withDate)}`);
  }
  const was = new Set(before.attendeeEmails);
  const now = new Set(after.attendeeEmails);
  const added = after.attendeeEmails.filter((e) => !was.has(e)).map(nm);
  const removed = before.attendeeEmails.filter((e) => !now.has(e)).map(nm);
  if (added.length || removed.length) {
    const seg: string[] = [];
    if (added.length) seg.push(`＋${added.join('・')}`);
    if (removed.length) seg.push(`−${removed.join('・')}`);
    parts.push(`参加: ${seg.join(' ')}`);
  }
  parts.push(appUrl);
  return parts.join('｜');
}
