import type { CommunityConfig, NotifyPayload } from '@community-calendar/shared';
import type { EventDraft } from '../../domain/eventForm';
import type { GroupEvent } from '../../domain/normalize';
import { AuthExpiredError, ConflictError, ForbiddenError, type GroupEventInput } from '../../google/calendar';
import { createGroupEvent, removeGroupEvent, updateGroupEvent, type ActionDeps } from './actions';

const config: CommunityConfig = {
  name: 'テスト会',
  ownerEmail: 'me@example.com',
  communityCalendarId: 'group-1',
  groupColor: '#e5484d',
  createdAt: '2026-11-30T00:00:00.000Z',
  members: [
    { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
    { email: 'a@example.com', name: 'A', color: '#2fb67c', calendarIds: ['a@example.com'] },
  ],
};

const draft: EventDraft = {
  title: '  ボドゲ会 ',
  startDate: '2026-12-12',
  startTime: '19:00',
  endDate: '2026-12-12',
  endTime: '23:00',
  attendeeEmails: ['Me@Example.com', 'a@example.com', 'me@example.com'],
};

const before: GroupEvent = {
  id: 'ev1',
  iCalUID: 'ev1@google.com',
  etag: '"etag-1"',
  title: '忘年会の買い出し',
  start: new Date('2026-12-26T13:00:00+09:00'),
  end: new Date('2026-12-26T17:00:00+09:00'),
  attendees: [
    { email: 'a@example.com', response: 'accepted' },
    { email: 'c@example.com', response: 'needsAction' },
  ],
  creatorEmail: 'a@example.com',
  updatedBy: null,
  updated: new Date('2026-12-10T21:04:00+09:00'),
};

function fakes() {
  const calls: string[] = [];
  const api = {
    insertGroupEvent: vi.fn(async (_cal: string, _b: GroupEventInput, _sendEmail: boolean) => {
      calls.push('insert');
      return { id: 'new', iCalUID: 'new@google.com', etag: '"1"', start: {}, end: {} };
    }),
    patchGroupEvent: vi.fn(async (_cal: string, _id: string, _etag: string, _b: GroupEventInput, _sendEmail: boolean) => {
      calls.push('patch');
      return { id: 'ev1', iCalUID: 'ev1@google.com', etag: '"2"', start: {}, end: {} };
    }),
    deleteGroupEvent: vi.fn(async (_cal: string, _id: string, _sendEmail: boolean) => {
      calls.push('delete');
    }),
  };
  const relay = {
    notify: vi.fn(async (_p: NotifyPayload) => {
      calls.push('notify');
      return true;
    }),
  };
  const deps: ActionDeps = { api, relay, config };
  return { api, relay, deps, calls };
}

test('createGroupEvent: insertGroupEvent → notify(created) の順。notify が false でも ok:true, discordOk:false', async () => {
  const { api, relay, deps, calls } = fakes();
  expect(await createGroupEvent(deps, draft, 'me@example.com', { sendEmail: false, notifyDiscord: true })).toEqual({ ok: true, discordOk: true });
  expect(calls).toEqual(['insert', 'notify']);
  expect(api.insertGroupEvent).toHaveBeenCalledWith('group-1', {
    title: 'ボドゲ会',
    start: new Date('2026-12-12T19:00:00+09:00'),
    end: new Date('2026-12-12T23:00:00+09:00'),
    attendeeEmails: ['me@example.com', 'a@example.com'],
    updatedBy: 'me@example.com',
    }, false);
  expect(relay.notify).toHaveBeenCalledWith({
    kind: 'created',
    event: {
      title: 'ボドゲ会',
      start: '2026-12-12T19:00:00+09:00',
      end: '2026-12-12T23:00:00+09:00',
      attendeeEmails: ['me@example.com', 'a@example.com'],
    },
  });

  relay.notify.mockResolvedValueOnce(false);
  expect(await createGroupEvent(deps, draft, 'me@example.com', { sendEmail: false, notifyDiscord: true })).toEqual({ ok: true, discordOk: false });
});

test('updateGroupEvent: patch に before.etag を渡し、ConflictError なら error:conflict（notify しない）', async () => {
  const { api, relay, deps } = fakes();
  api.patchGroupEvent.mockRejectedValueOnce(new ConflictError('Calendar API 412'));
  expect(await updateGroupEvent(deps, before, draft, 'me@example.com', { sendEmail: true, notifyDiscord: true })).toEqual({ ok: false, error: 'conflict' });
  expect(api.patchGroupEvent).toHaveBeenCalledWith('group-1', 'ev1', '"etag-1"', expect.objectContaining({ title: 'ボドゲ会' }), true);
  expect(relay.notify).not.toHaveBeenCalled();

  api.patchGroupEvent.mockRejectedValueOnce(new ForbiddenError('Calendar API 403'));
  expect(await updateGroupEvent(deps, before, draft, 'me@example.com', { sendEmail: true, notifyDiscord: true })).toEqual({ ok: false, error: 'forbidden' });
  api.patchGroupEvent.mockRejectedValueOnce(new Error('Calendar API 500'));
  expect(await updateGroupEvent(deps, before, draft, 'me@example.com', { sendEmail: true, notifyDiscord: true })).toEqual({ ok: false, error: 'other' });
  expect(relay.notify).not.toHaveBeenCalled();
});

test('updateGroupEvent: notify は updated で before/after を送る', async () => {
  const { relay, deps, calls } = fakes();
  const after: EventDraft = {
    title: '忘年会の買い出し',
    startDate: '2026-12-26',
    startTime: '14:00',
    endDate: '2026-12-26',
    endTime: '18:00',
    attendeeEmails: ['me@example.com', 'a@example.com'],
  };
  expect(await updateGroupEvent(deps, before, after, 'me@example.com', { sendEmail: true, notifyDiscord: true })).toEqual({ ok: true, discordOk: true });
  expect(calls).toEqual(['patch', 'notify']);
  expect(relay.notify).toHaveBeenCalledWith({
    kind: 'updated',
    before: {
      title: '忘年会の買い出し',
      start: '2026-12-26T13:00:00+09:00',
      end: '2026-12-26T17:00:00+09:00',
      attendeeEmails: ['a@example.com', 'c@example.com'],
    },
    after: {
      title: '忘年会の買い出し',
      start: '2026-12-26T14:00:00+09:00',
      end: '2026-12-26T18:00:00+09:00',
      attendeeEmails: ['me@example.com', 'a@example.com'],
    },
  });
});

test('AuthExpiredError → error:auth。フォームの入力は消えない', async () => {
  const { api, relay, deps } = fakes();
  const copy = structuredClone(draft);
  api.insertGroupEvent.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
  expect(await createGroupEvent(deps, draft, 'me@example.com', { sendEmail: false, notifyDiscord: true })).toEqual({ ok: false, error: 'auth' });
  api.patchGroupEvent.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
  expect(await updateGroupEvent(deps, before, draft, 'me@example.com', { sendEmail: true, notifyDiscord: true })).toEqual({ ok: false, error: 'auth' });
  api.deleteGroupEvent.mockRejectedValueOnce(new AuthExpiredError('Calendar API 401'));
  expect(await removeGroupEvent(deps, before, { sendEmail: false, notifyDiscord: true })).toEqual({ ok: false, error: 'auth' });
  expect(draft).toEqual(copy);
  expect(relay.notify).not.toHaveBeenCalled();
});

test('removeGroupEvent: deleteGroupEvent → notify(deleted)', async () => {
  const { api, relay, deps, calls } = fakes();
  expect(await removeGroupEvent(deps, before, { sendEmail: false, notifyDiscord: true })).toEqual({ ok: true, discordOk: true });
  expect(calls).toEqual(['delete', 'notify']);
  expect(api.deleteGroupEvent).toHaveBeenCalledWith('group-1', 'ev1', false);
  expect(relay.notify).toHaveBeenCalledWith({
    kind: 'deleted',
    event: {
      title: '忘年会の買い出し',
      start: '2026-12-26T13:00:00+09:00',
      end: '2026-12-26T17:00:00+09:00',
      attendeeEmails: ['a@example.com', 'c@example.com'],
    },
  });
});

test('sendEmail は呼び出しごとにそのまま API に渡す（作成 true・変更 false・削除 true）', async () => {
  const { api, relay, deps } = fakes();
  await createGroupEvent(deps, draft, 'me@example.com', { sendEmail: true, notifyDiscord: true });
  await updateGroupEvent(deps, before, draft, 'me@example.com', { sendEmail: false, notifyDiscord: true });
  await removeGroupEvent(deps, before, { sendEmail: true, notifyDiscord: true });
  expect(api.insertGroupEvent.mock.calls[0][2]).toBe(true);
  expect(api.patchGroupEvent.mock.calls[0][4]).toBe(false);
  expect(api.deleteGroupEvent.mock.calls[0][2]).toBe(true);
  expect(relay.notify).toHaveBeenCalledTimes(3);
});

test('notifyDiscord=false なら書き込みだけで notify を呼ばず ok:true, discordOk:true（作成・変更・削除）', async () => {
  const { relay, deps, calls } = fakes();
  const quiet = { sendEmail: false, notifyDiscord: false };
  expect(await createGroupEvent(deps, draft, 'me@example.com', quiet)).toEqual({ ok: true, discordOk: true });
  expect(await updateGroupEvent(deps, before, draft, 'me@example.com', quiet)).toEqual({ ok: true, discordOk: true });
  expect(await removeGroupEvent(deps, before, quiet)).toEqual({ ok: true, discordOk: true });
  expect(calls).toEqual(['insert', 'patch', 'delete']);
  expect(relay.notify).not.toHaveBeenCalled();
});

test('createGroupEvent: 日付をまたぐ予定は、開始日・終了日それぞれの日時で書き込み・投稿する', async () => {
  const { api, relay, deps } = fakes();
  const overnight = { ...draft, startDate: '2026-12-31', startTime: '22:00', endDate: '2027-01-01', endTime: '05:00' };
  await createGroupEvent(deps, overnight, 'me@example.com', { sendEmail: false, notifyDiscord: true });
  expect(api.insertGroupEvent.mock.calls[0][1]).toMatchObject({
    start: new Date('2026-12-31T22:00:00+09:00'),
    end: new Date('2027-01-01T05:00:00+09:00'),
  });
  expect(relay.notify.mock.calls[0][0]).toMatchObject({
    event: { start: '2026-12-31T22:00:00+09:00', end: '2027-01-01T05:00:00+09:00' },
  });
});
