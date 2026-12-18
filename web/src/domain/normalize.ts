import type { CalEvent } from './types';

export const GROUP_CALENDAR_ID = 'group';

type Response = 'needsAction' | 'declined' | 'tentative' | 'accepted';

export type GApiEvent = {
  id: string;
  iCalUID: string;
  etag: string;
  status?: string;
  summary?: string;
  visibility?: string;
  transparency?: 'opaque' | 'transparent';
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  attendees?: { email: string; self?: boolean; responseStatus?: Response }[];
  creator?: { email?: string };
  updated?: string;
  extendedProperties?: { shared?: Record<string, string> };
};

export type GroupEvent = {
  id: string;
  iCalUID: string;
  etag: string;
  title: string;
  start: Date;
  end: Date;
  attendees: { email: string; response: Response }[];
  creatorEmail: string;
  updatedBy: string | null;
  updated: Date;
  allDay?: true; // Google 側で作った終日の予定（このアプリでは作らない）
};

/** Google の時刻（dateTime は任意のオフセット、date は JST の 0 時として扱う） */
export function parseWhen(w: { dateTime?: string; date?: string }): Date {
  if (w.dateTime) return new Date(w.dateTime);
  return new Date(`${w.date}T00:00:00+09:00`);
}

const isAllDay = (e: GApiEvent) => e.start.date !== undefined && e.start.dateTime === undefined;

const sameEmail = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function toCalEvent(
  e: GApiEvent,
  calendarId: string,
  opts: { group: boolean; selfEmail?: string },
): CalEvent | null {
  if (e.status === 'cancelled') return null;
  const { selfEmail } = opts;
  const declined = (e.attendees ?? []).some(
    (a) =>
      (a.self === true || (selfEmail !== undefined && sameEmail(a.email, selfEmail))) &&
      a.responseStatus === 'declined',
  );
  return {
    id: e.id,
    iCalUID: e.iCalUID,
    calendarId,
    title: e.summary ?? null,
    start: parseWhen(e.start),
    end: parseWhen(e.end),
    allDay: isAllDay(e),
    busy: e.transparency !== 'transparent',
    declined,
    group: opts.group,
  };
}

export function toGroupEvent(e: GApiEvent): GroupEvent {
  return {
    id: e.id,
    iCalUID: e.iCalUID,
    etag: e.etag,
    title: e.summary ?? '',
    start: parseWhen(e.start),
    end: parseWhen(e.end),
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.email,
      response: a.responseStatus ?? 'needsAction',
    })),
    creatorEmail: e.creator?.email ?? '',
    updatedBy: e.extendedProperties?.shared?.ccUpdatedBy ?? null,
    updated: new Date(e.updated ?? 0),
    ...(isAllDay(e) ? { allDay: true as const } : {}),
  };
}

export function eventsForMember(own: CalEvent[], groups: GroupEvent[], memberEmail: string): CalEvent[] {
  const groupUids = new Set(groups.map((g) => g.iCalUID));
  const result = own.filter((e) => !groupUids.has(e.iCalUID));
  for (const g of groups) {
    const me = g.attendees.find((a) => sameEmail(a.email, memberEmail));
    if (!me) continue;
    result.push({
      id: g.id,
      iCalUID: g.iCalUID,
      calendarId: GROUP_CALENDAR_ID,
      title: g.title,
      start: g.start,
      end: g.end,
      allDay: false,
      busy: true,
      declined: me.response === 'declined',
      group: true,
    });
  }
  return result;
}
