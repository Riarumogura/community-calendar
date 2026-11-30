import type { createCalendarApi } from './calendar';

export type SharingApi = Pick<ReturnType<typeof createCalendarApi>, 'listAcl' | 'insertAcl'>;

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
