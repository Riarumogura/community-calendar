import { describe, expect, test, vi } from 'vitest';
import {
  AuthExpiredError,
  ConflictError,
  ForbiddenError,
  createCalendarApi,
} from './calendar';

type Call = { url: string; init: RequestInit };
function fake(responses: { status?: number; body?: unknown }[]) {
  const calls: Call[] = [];
  let i = 0;
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = responses[Math.min(i++, responses.length - 1)];
    const status = r.status ?? 200;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status });
  });
  return { f: f as unknown as typeof fetch, calls };
}
const B = 'https://www.googleapis.com/calendar/v3';
const hdr = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];

describe('calendar api', () => {
  test('listEvents は singleEvents=true・orderBy=startTime・timeMin/timeMax を付ける', async () => {
    const { f, calls } = fake([{ body: { items: [] } }]);
    const api = createCalendarApi(() => 'tok', f);
    await api.listEvents('a@example.com', new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'));
    const u = new URL(calls[0].url);
    expect(u.origin + u.pathname).toBe(`${B}/calendars/a%40example.com/events`);
    expect(u.searchParams.get('singleEvents')).toBe('true');
    expect(u.searchParams.get('orderBy')).toBe('startTime');
    expect(u.searchParams.get('timeMin')).toBe('2026-12-01T00:00:00.000Z');
    expect(u.searchParams.get('timeMax')).toBe('2026-12-31T00:00:00.000Z');
    expect(u.searchParams.get('maxResults')).toBe('2500');
    expect(hdr(calls[0], 'Authorization')).toBe('Bearer tok');
  });

  test('listEvents は nextPageToken をたどって全件返す（cancelled は除く）', async () => {
    const { f, calls } = fake([
      { body: { items: [{ id: '1' }], nextPageToken: 'p2' } },
      { body: { items: [{ id: '2' }, { id: '3', status: 'cancelled' }] } },
    ]);
    const api = createCalendarApi(() => 't', f);
    const r = await api.listEvents('c', new Date(0), new Date(1));
    expect(r.map((e) => e.id)).toEqual(['1', '2']);
    expect(new URL(calls[1].url).searchParams.get('pageToken')).toBe('p2');
  });

  const input = {
    title: 'もちつき',
    start: new Date('2026-12-05T01:00:00Z'),
    end: new Date('2026-12-05T02:00:00Z'),
    attendeeEmails: ['m1@example.com', 'm2@example.com'],
    updatedBy: 'm1@example.com',
  };
  const expectedBody = {
    summary: 'もちつき',
    start: { dateTime: '2026-12-05T01:00:00.000Z', timeZone: 'Asia/Tokyo' },
    end: { dateTime: '2026-12-05T02:00:00.000Z', timeZone: 'Asia/Tokyo' },
    attendees: [{ email: 'm1@example.com' }, { email: 'm2@example.com' }],
    extendedProperties: { shared: { ccUpdatedBy: 'm1@example.com' } },
  };

  test('insertGroupEvent は sendEmail=true で sendUpdates=all、attendees、timeZone Asia/Tokyo、extendedProperties.shared.ccUpdatedBy を送る', async () => {
    const { f, calls } = fake([{ body: { id: 'e1' } }]);
    const api = createCalendarApi(() => 't', f);
    const r = await api.insertGroupEvent('cal', input, true);
    expect(r.id).toBe('e1');
    expect(calls[0].url).toBe(`${B}/calendars/cal/events?sendUpdates=all`);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual(expectedBody);
  });

  test('patchGroupEvent は If-Match に etag を付け、412 なら ConflictError', async () => {
    const { f, calls } = fake([{ body: { id: 'e1' } }, { status: 412, body: {} }]);
    const api = createCalendarApi(() => 't', f);
    await api.patchGroupEvent('cal', 'e/1', '"etag1"', input, true);
    expect(calls[0].url).toBe(`${B}/calendars/cal/events/e%2F1?sendUpdates=all`);
    expect(calls[0].init.method).toBe('PATCH');
    expect(hdr(calls[0], 'If-Match')).toBe('"etag1"');
    expect(JSON.parse(calls[0].init.body as string)).toEqual(expectedBody);
    await expect(api.patchGroupEvent('cal', 'e1', '"x"', input, true)).rejects.toBeInstanceOf(ConflictError);
  });

  test('deleteGroupEvent は sendEmail=true で sendUpdates=all（404/410 は成功扱い）', async () => {
    const { f, calls } = fake([{ status: 204 }, { status: 404 }, { status: 410 }, { status: 500, body: { error: { message: 'boom' } } }]);
    const api = createCalendarApi(() => 't', f);
    await api.deleteGroupEvent('cal', 'e1', true);
    expect(calls[0].url).toBe(`${B}/calendars/cal/events/e1?sendUpdates=all`);
    expect(calls[0].init.method).toBe('DELETE');
    await api.deleteGroupEvent('cal', 'e1', true);
    await api.deleteGroupEvent('cal', 'e1', true);
    await expect(api.deleteGroupEvent('cal', 'e1', true)).rejects.toThrow(/500.*boom/);
  });

  test('sendEmail=false なら作成・変更・削除とも sendUpdates=none', async () => {
    const { f, calls } = fake([{ body: { id: 'e1' } }, { body: { id: 'e1' } }, { status: 204 }]);
    const api = createCalendarApi(() => 't', f);
    await api.insertGroupEvent('cal', input, false);
    await api.patchGroupEvent('cal', 'e1', '"etag1"', input, false);
    await api.deleteGroupEvent('cal', 'e1', false);
    expect(calls.map((c) => c.url)).toEqual([
      `${B}/calendars/cal/events?sendUpdates=none`,
      `${B}/calendars/cal/events/e1?sendUpdates=none`,
      `${B}/calendars/cal/events/e1?sendUpdates=none`,
    ]);
  });

  test('401 → AuthExpiredError、403 → ForbiddenError', async () => {
    const { f } = fake([{ status: 401, body: {} }, { status: 403, body: {} }]);
    const api = createCalendarApi(() => 't', f);
    await expect(api.getEvent('c', 'e')).rejects.toBeInstanceOf(AuthExpiredError);
    await expect(api.getEvent('c', 'e')).rejects.toBeInstanceOf(ForbiddenError);
  });

  test('getEvent と createCalendar', async () => {
    const { f, calls } = fake([{ body: { id: 'e' } }, { body: { id: 'newcal' } }]);
    const api = createCalendarApi(() => 't', f);
    await api.getEvent('c', 'e');
    expect(calls[0].url).toBe(`${B}/calendars/c/events/e`);
    expect(await api.createCalendar('みんな')).toEqual({ id: 'newcal' });
    expect(calls[1].url).toBe(`${B}/calendars`);
    expect(calls[1].init.method).toBe('POST');
    expect(JSON.parse(calls[1].init.body as string)).toEqual({ summary: 'みんな', timeZone: 'Asia/Tokyo' });
  });

  test('listAcl は items を返す', async () => {
    const items = [{ scope: { type: 'user', value: 'a@example.com' }, role: 'reader' }];
    const { f, calls } = fake([{ body: { items } }]);
    const api = createCalendarApi(() => 't', f);
    expect(await api.listAcl('c')).toEqual(items);
    expect(calls[0].url).toBe(`${B}/calendars/c/acl`);
  });

  test('insertAcl は sendNotifications=false で role と scope{type:user,value} を送る', async () => {
    const { f, calls } = fake([{ body: {} }]);
    const api = createCalendarApi(() => 't', f);
    await api.insertAcl('c', 'a@example.com', 'writer');
    expect(calls[0].url).toBe(`${B}/calendars/c/acl?sendNotifications=false`);
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      role: 'writer',
      scope: { type: 'user', value: 'a@example.com' },
    });
  });

  test('listOwnedCalendars は calendarList を minAccessRole=owner で取る', async () => {
    const { f, calls } = fake([
      { body: { items: [{ id: 'a', summary: 'A', primary: true, extra: 1 }, { id: 'b', summary: 'B' }] } },
    ]);
    const api = createCalendarApi(() => 't', f);
    expect(await api.listOwnedCalendars()).toEqual([
      { id: 'a', summary: 'A', primary: true },
      { id: 'b', summary: 'B', primary: false },
    ]);
    expect(calls[0].url).toBe(`${B}/users/me/calendarList?minAccessRole=owner`);
  });

  test('patchAcl / deleteAcl / patchAttendees の URL・メソッド・body', async () => {
    const { f, calls } = fake([{ body: {} }, { status: 404 }, { body: {} }]);
    const api = createCalendarApi(() => 'tok', f);
    await api.patchAcl('c@x.com', 'a@x.com', 'reader');
    await api.deleteAcl('c@x.com', 'a@x.com');
    await api.patchAttendees('c@x.com', 'ev1', ['a@x.com'], 'me@x.com');
    expect(calls[0].url).toBe(`${B}/calendars/c%40x.com/acl/user%3Aa%40x.com?sendNotifications=false`);
    expect(calls[0].init.method).toBe('PATCH');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ role: 'reader' });
    expect(calls[1].url).toBe(`${B}/calendars/c%40x.com/acl/user%3Aa%40x.com`);
    expect(calls[1].init.method).toBe('DELETE');
    expect(calls[2].url).toBe(`${B}/calendars/c%40x.com/events/ev1?sendUpdates=none`);
    expect(calls[2].init.method).toBe('PATCH');
    expect(hdr(calls[2], 'If-Match')).toBeUndefined();
    expect(JSON.parse(calls[2].init.body as string)).toEqual({
      attendees: [{ email: 'a@x.com' }],
      extendedProperties: { shared: { ccUpdatedBy: 'me@x.com' } },
    });
  });
});
