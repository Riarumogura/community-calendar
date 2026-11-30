import type { EventDraft } from './eventForm';

export type Change =
  | { kind: 'title'; from: string; to: string }
  | { kind: 'time'; from: string; to: string }
  | { kind: 'added'; emails: string[] }
  | { kind: 'removed'; emails: string[] };

const WEEKDAYS = '日月火水木金土';

/** 'YYYY-MM-DD' を 'M/D(曜)' にする（暦の計算のみで端末のタイムゾーンに依存しない） */
function mdWeekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}/${d}(${WEEKDAYS[w]})`;
}

function timeText(d: EventDraft, withDate: boolean): string {
  const hm = `${d.startTime}–${d.endTime}`;
  return withDate ? `${mdWeekday(d.date)} ${hm}` : hm;
}

export function diffDraft(before: EventDraft, after: EventDraft): Change[] {
  const changes: Change[] = [];
  if (before.title !== after.title) changes.push({ kind: 'title', from: before.title, to: after.title });
  if (before.date !== after.date || before.startTime !== after.startTime || before.endTime !== after.endTime) {
    const withDate = before.date !== after.date;
    changes.push({ kind: 'time', from: timeText(before, withDate), to: timeText(after, withDate) });
  }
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
