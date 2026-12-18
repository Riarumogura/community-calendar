import { formatRange, formatRangeChange } from '@community-calendar/shared';
import { draftRange, type EventDraft } from './eventForm';

export type Change =
  | { kind: 'title'; from: string; to: string }
  | { kind: 'time'; from: string; to: string }
  | { kind: 'added'; emails: string[] }
  | { kind: 'removed'; emails: string[] };

const WHEN = ['startDate', 'startTime', 'endDate', 'endTime'] as const;

/** 日時の変更前・変更後。入力の途中で解釈できない側は空にする */
function timeChange(before: EventDraft, after: EventDraft): { from: string; to: string } {
  const b = draftRange(before);
  const a = draftRange(after);
  if (b && a) return formatRangeChange(b, a);
  return { from: b ? formatRange(b.start, b.end) : '', to: a ? formatRange(a.start, a.end) : '' };
}

export function diffDraft(before: EventDraft, after: EventDraft): Change[] {
  const changes: Change[] = [];
  if (before.title !== after.title) changes.push({ kind: 'title', from: before.title, to: after.title });
  if (WHEN.some((k) => before[k] !== after[k])) changes.push({ kind: 'time', ...timeChange(before, after) });
  const lower = (xs: string[]) => new Set(xs.map((x) => x.toLowerCase()));
  const b = lower(before.attendeeEmails);
  const a = lower(after.attendeeEmails);
  const added = after.attendeeEmails.filter((e) => !b.has(e.toLowerCase()));
  const removed = before.attendeeEmails.filter((e) => !a.has(e.toLowerCase()));
  if (added.length > 0) changes.push({ kind: 'added', emails: added });
  if (removed.length > 0) changes.push({ kind: 'removed', emails: removed });
  return changes;
}

/** 名前の直後に「の」を続ける。英数字で終わるときだけ空白を挟む（「自分の」「C の」） */
function nameList(emails: string[], nameOf: (email: string) => string): string {
  const names = emails.map(nameOf).join('、');
  return /[\x00-\x7F]$/.test(names) ? `${names} の` : `${names}の`;
}

export function describeChanges(changes: Change[], nameOf: (email: string) => string): string[] {
  return changes.map((c) => {
    switch (c.kind) {
      case 'title':
        return `タイトル 「${c.from}」 → 「${c.to}」`;
      case 'time':
        return `時刻 ${c.from} → ${c.to}（参加者全員のカレンダーで変わります）`;
      case 'added':
        return `${nameList(c.emails, nameOf)} Google カレンダーに追加されます`;
      case 'removed':
        return `${nameList(c.emails, nameOf)} Google カレンダーから削除されます`;
    }
  });
}
