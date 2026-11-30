import { MEMBER_COLORS, type Member } from '@community-calendar/shared';

/** 見ている本人を先頭にし、ほかは登録順のまま */
export function orderMembers(members: Member[], viewerEmail: string): Member[] {
  const v = viewerEmail.toLowerCase();
  const i = members.findIndex((m) => m.email.toLowerCase() === v);
  if (i < 0) return members;
  return [members[i], ...members.slice(0, i), ...members.slice(i + 1)];
}

/** 登録順に MEMBER_COLORS を割り当てる（足りなければ繰り返す） */
export function assignColors(emails: string[]): { email: string; color: string }[] {
  return emails.map((email, i) => ({ email, color: MEMBER_COLORS[i % MEMBER_COLORS.length] }));
}
