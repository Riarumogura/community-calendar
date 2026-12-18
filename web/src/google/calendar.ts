import type { GApiEvent } from '../domain/normalize';

export class AuthExpiredError extends Error {}
export class ForbiddenError extends Error {}
export class ConflictError extends Error {} // 412（ETag 不一致）

export type GroupEventInput = {
  title: string;
  start: Date;
  end: Date;
  attendeeEmails: string[];
  updatedBy: string;
};

const BASE = 'https://www.googleapis.com/calendar/v3';
const TZ = 'Asia/Tokyo';
const enc = encodeURIComponent;

function eventBody(b: GroupEventInput) {
  return {
    summary: b.title,
    start: { dateTime: b.start.toISOString(), timeZone: TZ },
    end: { dateTime: b.end.toISOString(), timeZone: TZ },
    attendees: b.attendeeEmails.map((email) => ({ email })),
    extendedProperties: { shared: { ccUpdatedBy: b.updatedBy } },
  };
}

export function createCalendarApi(
  getToken: () => string,
  fetchImpl: typeof fetch = (...a) => globalThis.fetch(...a),
) {
  async function request(
    path: string,
    opts: { method?: string; body?: unknown; headers?: Record<string, string>; okStatuses?: number[] } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${getToken()}`,
      ...opts.headers,
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetchImpl(`${BASE}${path}`, {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    if (res.ok || opts.okStatuses?.includes(res.status)) return res;
    let detail = '';
    try {
      const j = (await res.json()) as { error?: { message?: string } };
      detail = j.error?.message ?? '';
    } catch {
      /* body is not JSON */
    }
    const msg = `Calendar API ${res.status}${detail ? `: ${detail}` : ''}`;
    if (res.status === 401) throw new AuthExpiredError(msg);
    if (res.status === 403) throw new ForbiddenError(msg);
    if (res.status === 412) throw new ConflictError(msg);
    throw new Error(msg);
  }

  const json = async <T>(p: Promise<Response>) => (await p).json() as Promise<T>;
  const sendUpdates = (sendEmail: boolean) => (sendEmail ? 'all' : 'none');

  return {
    async listEvents(calendarId: string, timeMin: Date, timeMax: Date): Promise<GApiEvent[]> {
      const out: GApiEvent[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({
          singleEvents: 'true',
          orderBy: 'startTime',
          timeMin: timeMin.toISOString(),
          timeMax: timeMax.toISOString(),
          maxResults: '2500',
        });
        if (pageToken) q.set('pageToken', pageToken);
        const page = await json<{ items?: GApiEvent[]; nextPageToken?: string }>(
          request(`/calendars/${enc(calendarId)}/events?${q}`),
        );
        out.push(...(page.items ?? []).filter((e) => e.status !== 'cancelled'));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return out;
    },

    /** sendEmail: 参加者に Google からメールを送るか（予定ごとに画面で選ぶ。初期値は送らない） */
    insertGroupEvent(calendarId: string, body: GroupEventInput, sendEmail: boolean): Promise<GApiEvent> {
      return json(
        request(`/calendars/${enc(calendarId)}/events?sendUpdates=${sendUpdates(sendEmail)}`, {
          method: 'POST',
          body: eventBody(body),
        }),
      );
    },

    patchGroupEvent(
      calendarId: string,
      eventId: string,
      etag: string,
      body: GroupEventInput,
      sendEmail: boolean,
    ): Promise<GApiEvent> {
      return json(
        request(`/calendars/${enc(calendarId)}/events/${enc(eventId)}?sendUpdates=${sendUpdates(sendEmail)}`, {
          method: 'PATCH',
          headers: { 'If-Match': etag },
          body: eventBody(body),
        }),
      );
    },

    async deleteGroupEvent(calendarId: string, eventId: string, sendEmail: boolean): Promise<void> {
      await request(`/calendars/${enc(calendarId)}/events/${enc(eventId)}?sendUpdates=${sendUpdates(sendEmail)}`, {
        method: 'DELETE',
        okStatuses: [404, 410],
      });
    },

    getEvent(calendarId: string, eventId: string): Promise<GApiEvent> {
      return json(request(`/calendars/${enc(calendarId)}/events/${enc(eventId)}`));
    },

    async createCalendar(summary: string): Promise<{ id: string }> {
      const c = await json<{ id: string }>(
        request('/calendars', { method: 'POST', body: { summary, timeZone: TZ } }),
      );
      return { id: c.id };
    },

    async listAcl(calendarId: string): Promise<{ scope: { type: string; value?: string }; role: string }[]> {
      const r = await json<{ items?: { scope: { type: string; value?: string }; role: string }[] }>(
        request(`/calendars/${enc(calendarId)}/acl`),
      );
      return r.items ?? [];
    },

    async insertAcl(calendarId: string, email: string, role: 'reader' | 'writer' | 'owner'): Promise<void> {
      await request(`/calendars/${enc(calendarId)}/acl?sendNotifications=false`, {
        method: 'POST',
        body: { role, scope: { type: 'user', value: email } },
      });
    },

    async patchAcl(calendarId: string, email: string, role: 'reader' | 'writer' | 'owner'): Promise<void> {
      await request(`/calendars/${enc(calendarId)}/acl/${enc(`user:${email}`)}?sendNotifications=false`, {
        method: 'PATCH',
        body: { role },
      });
    },

    async deleteAcl(calendarId: string, email: string): Promise<void> {
      await request(`/calendars/${enc(calendarId)}/acl/${enc(`user:${email}`)}`, {
        method: 'DELETE',
        okStatuses: [404, 410],
      });
    },

    /** 参加者だけを差し替える（If-Match なし・通知なし） */
    async patchAttendees(calendarId: string, eventId: string, attendeeEmails: string[], updatedBy: string): Promise<void> {
      await request(`/calendars/${enc(calendarId)}/events/${enc(eventId)}?sendUpdates=none`, {
        method: 'PATCH',
        body: {
          attendees: attendeeEmails.map((email) => ({ email })),
          extendedProperties: { shared: { ccUpdatedBy: updatedBy } },
        },
      });
    },

    async listOwnedCalendars(): Promise<{ id: string; summary: string; primary: boolean }[]> {
      const r = await json<{ items?: { id: string; summary: string; primary?: boolean }[] }>(
        request('/users/me/calendarList?minAccessRole=owner'),
      );
      return (r.items ?? []).map((c) => ({ id: c.id, summary: c.summary, primary: !!c.primary }));
    },
  };
}
