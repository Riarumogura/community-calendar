import { MEMBER_COLORS } from './types.js';
import type { CommunityConfig, CommunitySettings, Member, RemovedMember, Role } from './types.js';

export const DEFAULT_SETTINGS: CommunitySettings = { membersCanCreate: true, membersCanEditOthers: false };
export const DEFAULT_MAX_MEMBERS = 4;
export const REMOVED_RETENTION_DAYS = 90;
// 設計書 3.7: 管理者が Google の ACL を変えられると実機で確認できるまで false（安全側）
export const ADMIN_MANAGES_ACL = false;

export type Action = 'createEvent' | 'changeSettings' | 'manageMembers' | 'manageAdmins';

const lc = (s: string) => s.toLowerCase();

export function normalizeConfig(c: CommunityConfig): Required<Pick<CommunityConfig, 'settings' | 'limits' | 'removedMembers'>> & CommunityConfig {
  return {
    ...c,
    members: c.members.map((m) => ({ ...m, role: m.role ?? 'member' })),
    settings: { ...DEFAULT_SETTINGS, ...c.settings },
    limits: { maxMembers: c.limits?.maxMembers ?? DEFAULT_MAX_MEMBERS },
    removedMembers: (c.removedMembers ?? []).map((r) => ({ ...r })),
  };
}

export function pruneRemoved(list: RemovedMember[], now: Date): RemovedMember[] {
  const limit = REMOVED_RETENTION_DAYS * 86400000;
  return list.filter((r) => now.getTime() - new Date(r.removedAt).getTime() <= limit);
}

export function roleOf(c: CommunityConfig, email: string): 'owner' | Role | null {
  const e = lc(email);
  if (lc(c.ownerEmail) === e) return 'owner';
  const m = c.members.find((x) => lc(x.email) === e);
  return m ? (m.role ?? 'member') : null;
}

export function can(c: CommunityConfig, email: string, action: Action): boolean {
  const r = roleOf(c, email);
  if (!r) return false;
  switch (action) {
    case 'createEvent': return r === 'owner' || r === 'admin' || (r === 'member' && normalizeConfig(c).settings.membersCanCreate);
    case 'changeSettings':
    case 'manageMembers': return r === 'owner' || r === 'admin';
    case 'manageAdmins': return r === 'owner';
  }
}

export function canEditEvent(c: CommunityConfig, email: string, creatorEmail: string): boolean {
  const r = roleOf(c, email);
  if (r === 'owner' || r === 'admin') return true;
  if (r !== 'member') return false;
  const s = normalizeConfig(c).settings;
  return s.membersCanCreate && (lc(email) === lc(creatorEmail) || s.membersCanEditOthers);
}

export function canSetRole(c: CommunityConfig, actor: string, target: string, next: Role): boolean {
  if (lc(actor) === lc(target)) return false;
  const a = roleOf(c, actor), t = roleOf(c, target);
  if (!t || t === 'owner') return false;
  if (a === 'owner') return true;
  if (a === 'admin') return (t === 'member' || t === 'viewer') && (next === 'member' || next === 'viewer');
  return false;
}

export function canRemove(c: CommunityConfig, actor: string, target: string): boolean {
  if (lc(actor) === lc(target)) return false;
  const a = roleOf(c, actor), t = roleOf(c, target);
  if (!t || t === 'owner') return false;
  if (a === 'owner') return true;
  if (a === 'admin') return t === 'member' || t === 'viewer';
  return false;
}

export function aclRoleFor(c: CommunityConfig, email: string): 'owner' | 'writer' | 'reader' | null {
  const r = roleOf(c, email);
  if (!r || r === 'owner') return null;
  if (r === 'admin') return ADMIN_MANAGES_ACL ? 'owner' : 'writer';
  if (r === 'member') return normalizeConfig(c).settings.membersCanCreate ? 'writer' : 'reader';
  return 'reader';
}

export function canSyncAcl(c: CommunityConfig, email: string): boolean {
  const r = roleOf(c, email);
  return r === 'owner' || (ADMIN_MANAGES_ACL && r === 'admin');
}

export function nextFreeColor(members: Member[]): string {
  const used = new Set(members.map((m) => m.color));
  return MEMBER_COLORS.find((col) => !used.has(col)) ?? MEMBER_COLORS[members.length % MEMBER_COLORS.length];
}
