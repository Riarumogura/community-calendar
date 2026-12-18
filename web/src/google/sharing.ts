import { aclRoleFor, normalizeConfig } from '@community-calendar/shared';
import type { CommunityConfig } from '@community-calendar/shared';
import { parseWhen } from '../domain/normalize';
import type { createCalendarApi } from './calendar';

type Api = ReturnType<typeof createCalendarApi>;
export type SharingApi = Pick<Api, 'listAcl' | 'insertAcl'>;
export type AclSyncApi = Pick<Api, 'listAcl' | 'insertAcl' | 'patchAcl' | 'deleteAcl'>;
export type MembershipApi = Pick<Api, 'listEvents' | 'patchAttendees'>;

/**
 * カレンダーの ACL に載っていない相手にだけ role を付ける（順番に1件ずつ）。
 * すでに何らかの権限（reader / writer / owner）で載っている相手と、自分自身は飛ばす。
 */
async function grantMissing(
  api: SharingApi,
  calendarId: string,
  emails: string[],
  role: 'reader' | 'writer',
  selfEmail: string,
): Promise<number> {
  const acl = await api.listAcl(calendarId);
  const present = new Set(
    acl.filter((a) => a.scope.type === 'user' && a.scope.value).map((a) => a.scope.value!.toLowerCase()),
  );
  // 自分の権限は変えられない（Google が 403 を返す）ので、ACL の中身に関係なく必ず除く
  present.add(selfEmail.toLowerCase());
  let added = 0;
  for (const email of emails) {
    const key = email.toLowerCase();
    if (present.has(key)) continue;
    await api.insertAcl(calendarId, email, role);
    present.add(key);
    added += 1;
  }
  return added;
}

/** 自分の選んだカレンダーを他のメンバーに「閲覧」で共有する（ログインのたびに呼ぶ） */
export async function ensureSharing(
  api: SharingApi,
  myCalendarIds: string[],
  otherEmails: string[],
  selfEmail: string,
): Promise<{ added: number }> {
  let added = 0;
  for (const id of myCalendarIds) {
    added += await grantMissing(api, id, otherEmails, 'reader', selfEmail);
  }
  return { added };
}

/** コミュニティ共有カレンダーをメンバーに「変更」権限で共有する（やり直しても重複しない） */
export async function shareCommunityCalendar(
  api: SharingApi,
  calendarId: string,
  memberEmails: string[],
  selfEmail: string,
): Promise<void> {
  await grantMissing(api, calendarId, memberEmails, 'writer', selfEmail);
}

const lc = (s: string) => s.toLowerCase();

/** 共有カレンダーの ACL を設定（メンバーの役割）に合わせる。メンバーと外した人のメールだけに触る */
export async function syncCommunityAcl(
  api: AclSyncApi,
  config: CommunityConfig,
  selfEmail: string,
  opts?: { signal?: AbortSignal },
): Promise<{ changed: number; failed: string[] }> {
  const signal = opts?.signal;
  const c = normalizeConfig(config);
  const skip = new Set([lc(selfEmail), lc(c.ownerEmail)]);
  const memberSet = new Set(c.members.map((m) => lc(m.email)));
  const targets = new Map<string, string>();
  for (const e of [...c.members.map((m) => m.email), ...c.removedMembers.map((r) => r.email)]) {
    if (!skip.has(lc(e)) && !targets.has(lc(e))) targets.set(lc(e), e);
  }
  const acl = await api.listAcl(c.communityCalendarId);
  if (signal?.aborted) return { changed: 0, failed: [] };
  const current = new Map<string, { role: string; email: string }>();
  for (const a of acl) if (a.scope.type === 'user' && a.scope.value) current.set(lc(a.scope.value), { role: a.role, email: a.scope.value });

  let changed = 0;
  const failed: string[] = [];
  for (const [key, email] of targets) {
    if (signal?.aborted) break; // 中止後は ACL を一切書かない
    try {
      const have = current.get(key);
      if (memberSet.has(key)) {
        const want = aclRoleFor(c, email);
        if (!want) continue;
        if (have === undefined) await api.insertAcl(c.communityCalendarId, email, want);
        else if (have.role !== want) await api.patchAcl(c.communityCalendarId, have.email, want);
        else continue;
      } else if (have !== undefined) {
        await api.deleteAcl(c.communityCalendarId, have.email);
      } else continue;
      changed += 1;
    } catch {
      failed.push(email);
    }
  }
  return { changed, failed };
}

const isReaderOf = (acl: { scope: { type: string; value?: string }; role: string }[], key: string) =>
  acl.some((a) => a.scope.type === 'user' && a.scope.value && lc(a.scope.value) === key && a.role === 'reader');

/** 自分のカレンダーに「閲覧」で共有している、外された人のメール */
export async function listSharedToRemoved(
  api: Pick<AclSyncApi, 'listAcl'>,
  myCalendarIds: string[],
  removedEmails: string[],
): Promise<string[]> {
  const wanted = [...new Set(removedEmails.map(lc))];
  const found = new Set<string>();
  for (const id of myCalendarIds) {
    const acl = await api.listAcl(id);
    for (const k of wanted) if (isReaderOf(acl, k)) found.add(k);
  }
  return wanted.filter((k) => found.has(k));
}

/** その人への「閲覧」共有だけを自分のカレンダーから外す */
export async function revokeShare(
  api: Pick<AclSyncApi, 'listAcl' | 'deleteAcl'>,
  myCalendarIds: string[],
  email: string,
): Promise<void> {
  const key = lc(email);
  for (const id of myCalendarIds) {
    const hit = (await api.listAcl(id)).find(
      (a) => a.scope.type === 'user' && a.scope.value && lc(a.scope.value) === key && a.role === 'reader',
    );
    if (hit) await api.deleteAcl(id, hit.scope.value!);
  }
}

/** これから終わる予定（400日先まで）の参加者からその人を外す */
export async function removeFromUpcomingEvents(
  api: MembershipApi,
  calendarId: string,
  email: string,
  updatedBy: string,
  now: Date,
): Promise<{ updated: number; failed: number }> {
  const events = await api.listEvents(calendarId, now, new Date(now.getTime() + 400 * 86400000));
  const key = lc(email);
  let updated = 0;
  let failed = 0;
  for (const e of events) {
    const attendees = e.attendees ?? [];
    if (parseWhen(e.end).getTime() <= now.getTime()) continue;
    if (!attendees.some((a) => lc(a.email) === key)) continue;
    try {
      await api.patchAttendees(calendarId, e.id, attendees.filter((a) => lc(a.email) !== key).map((a) => a.email), updatedBy);
      updated += 1;
    } catch {
      failed += 1;
    }
  }
  return { updated, failed };
}
