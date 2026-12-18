import { describe, it, expect } from 'vitest';
import {
  ADMIN_MANAGES_ACL, DEFAULT_MAX_MEMBERS, DEFAULT_SETTINGS, REMOVED_RETENTION_DAYS,
  aclRoleFor, can, canEditEvent, canRemove, canSetRole, canSyncAcl, nextFreeColor,
  normalizeConfig, pruneRemoved, roleOf, MEMBER_COLORS,
  type CommunityConfig, type Member, type Role,
} from '../src/types';

const m = (email: string, role?: Role, color = '#000'): Member => ({ email, name: email, color, calendarIds: [], ...(role ? { role } : {}) });
const make = (settings: { membersCanCreate: boolean; membersCanEditOthers: boolean } = DEFAULT_SETTINGS): CommunityConfig => ({
  name: 'c', ownerEmail: 'owner@example.com', communityCalendarId: 'cal', groupColor: '#f00', createdAt: '2026-01-01T00:00:00Z',
  members: [m('owner@example.com', 'viewer'), m('admin@example.com', 'admin'), m('member@example.com', 'member'), m('viewer@example.com', 'viewer')],
  settings,
});
const people = { owner: 'owner@example.com', admin: 'admin@example.com', member: 'member@example.com', viewer: 'viewer@example.com' } as const;

describe('permissions table (design 2.2)', () => {
  for (const create of [true, false]) for (const others of [true, false]) {
    const c = make({ membersCanCreate: create, membersCanEditOthers: others });
    const label = `create=${create} others=${others}`;
    it(`can: ${label}`, () => {
      const exp = {
        owner: { createEvent: true, changeSettings: true, manageMembers: true, manageAdmins: true },
        admin: { createEvent: true, changeSettings: true, manageMembers: true, manageAdmins: false },
        member: { createEvent: create, changeSettings: false, manageMembers: false, manageAdmins: false },
        viewer: { createEvent: false, changeSettings: false, manageMembers: false, manageAdmins: false },
      } as const;
      for (const r of Object.keys(people) as (keyof typeof people)[])
        for (const [a, v] of Object.entries(exp[r])) expect(can(c, people[r], a as never), `${r} ${a}`).toBe(v);
      expect(can(c, 'nobody@example.com', 'createEvent')).toBe(false);
    });
    it(`canEditEvent: ${label}`, () => {
      expect(canEditEvent(c, people.owner, 'x@example.com')).toBe(true);
      expect(canEditEvent(c, people.owner, people.owner)).toBe(true);
      expect(canEditEvent(c, people.admin, 'x@example.com')).toBe(true);
      expect(canEditEvent(c, people.admin, people.admin)).toBe(true);
      expect(canEditEvent(c, people.member, people.member)).toBe(create);
      expect(canEditEvent(c, people.member, 'x@example.com')).toBe(create && others);
      expect(canEditEvent(c, people.viewer, people.viewer)).toBe(false);
      expect(canEditEvent(c, people.viewer, 'x@example.com')).toBe(false);
      expect(canEditEvent(c, 'nobody@example.com', 'nobody@example.com')).toBe(false);
    });
  }
  it('canEditEvent compares creator case-insensitively', () => {
    expect(canEditEvent(make(), people.member, 'MEMBER@Example.com')).toBe(true);
  });
});

describe('roleOf', () => {
  it('owner row with role viewer is still owner', () => expect(roleOf(make(), 'owner@example.com')).toBe('owner'));
  it('is case-insensitive', () => {
    expect(roleOf(make(), 'ME@EXAMPLE.COM')).toBeNull();
    expect(roleOf(make(), 'MEMBER@EXAMPLE.COM')).toBe('member');
    expect(roleOf(make(), 'Owner@Example.com')).toBe('owner');
  });
  it('defaults missing role to member; non-member null', () => {
    const c = make(); c.members.push(m('plain@example.com'));
    expect(roleOf(c, 'plain@example.com')).toBe('member');
    expect(roleOf(c, 'x@example.com')).toBeNull();
  });
});

describe('canSetRole', () => {
  const c = make();
  it('admin: only member<->viewer', () => {
    expect(canSetRole(c, people.admin, people.member, 'viewer')).toBe(true);
    expect(canSetRole(c, people.admin, people.viewer, 'member')).toBe(true);
    expect(canSetRole(c, people.admin, people.member, 'admin')).toBe(false);
    expect(canSetRole(c, people.admin, people.owner, 'member')).toBe(false);
    expect(canSetRole(c, people.admin, people.admin, 'member')).toBe(false);
    c.members.push(m('admin2@example.com', 'admin'));
    expect(canSetRole(c, people.admin, 'admin2@example.com', 'member')).toBe(false);
    expect(canSetRole(c, people.admin, 'nobody@example.com', 'member')).toBe(false);
  });
  it('owner: anyone but self, to any role', () => {
    for (const t of [people.admin, people.member, people.viewer]) for (const r of ['admin', 'member', 'viewer'] as Role[])
      expect(canSetRole(c, people.owner, t, r)).toBe(true);
    expect(canSetRole(c, people.owner, people.owner, 'admin')).toBe(false);
    expect(canSetRole(c, people.owner, 'nobody@example.com', 'member')).toBe(false);
  });
  it('member/viewer cannot; case-insensitive', () => {
    expect(canSetRole(c, people.member, people.viewer, 'member')).toBe(false);
    expect(canSetRole(c, people.viewer, people.member, 'viewer')).toBe(false);
    expect(canSetRole(c, 'OWNER@example.com', 'MEMBER@example.com', 'admin')).toBe(true);
    expect(canSetRole(c, 'OWNER@example.com', 'owner@EXAMPLE.com', 'admin')).toBe(false);
  });
});

describe('canRemove', () => {
  const c = make();
  it('admin cannot remove admin, owner, self', () => {
    c.members.push(m('admin2@example.com', 'admin'));
    expect(canRemove(c, people.admin, 'admin2@example.com')).toBe(false);
    expect(canRemove(c, people.admin, people.owner)).toBe(false);
    expect(canRemove(c, people.admin, people.admin)).toBe(false);
    expect(canRemove(c, people.admin, people.member)).toBe(true);
    expect(canRemove(c, people.admin, people.viewer)).toBe(true);
  });
  it('owner removes anyone but self/non-member', () => {
    expect(canRemove(c, people.owner, people.admin)).toBe(true);
    expect(canRemove(c, people.owner, people.member)).toBe(true);
    expect(canRemove(c, people.owner, people.owner)).toBe(false);
    expect(canRemove(c, people.owner, 'nobody@example.com')).toBe(false);
    expect(canRemove(c, people.member, people.viewer)).toBe(false);
  });
});

describe('aclRoleFor (design 2.3)', () => {
  it('maps roles; admin is writer while ADMIN_MANAGES_ACL=false', () => {
    expect(ADMIN_MANAGES_ACL).toBe(false);
    const on = make(), off = make({ membersCanCreate: false, membersCanEditOthers: false });
    expect(aclRoleFor(on, people.owner)).toBeNull();
    expect(aclRoleFor(on, people.admin)).toBe('writer');
    expect(aclRoleFor(on, people.member)).toBe('writer');
    expect(aclRoleFor(off, people.member)).toBe('reader');
    expect(aclRoleFor(on, people.viewer)).toBe('reader');
    expect(aclRoleFor(on, 'nobody@example.com')).toBeNull();
  });
});

describe('canSyncAcl', () => {
  it('owner only while ADMIN_MANAGES_ACL=false', () => {
    const c = make();
    expect(canSyncAcl(c, people.owner)).toBe(true);
    expect(canSyncAcl(c, people.admin)).toBe(ADMIN_MANAGES_ACL);
    expect(canSyncAcl(c, people.member)).toBe(false);
    expect(canSyncAcl(c, 'nobody@example.com')).toBe(false);
  });
});

describe('normalizeConfig', () => {
  it('fills defaults without mutating input', () => {
    const c: CommunityConfig = { ...make(), settings: undefined };
    delete c.settings;
    c.members = [{ email: 'owner@example.com', name: 'o', color: '#1', calendarIds: [] }];
    const snap = JSON.parse(JSON.stringify(c));
    const n = normalizeConfig(c);
    expect(c).toEqual(snap);
    expect(n.settings).toEqual({ membersCanCreate: true, membersCanEditOthers: false });
    expect(n.limits).toEqual({ maxMembers: DEFAULT_MAX_MEMBERS });
    expect(DEFAULT_MAX_MEMBERS).toBe(4);
    expect(n.removedMembers).toEqual([]);
    expect(n.members[0].role).toBe('member');
    n.settings.membersCanCreate = false;
    expect(DEFAULT_SETTINGS.membersCanCreate).toBe(true);
  });
  it('keeps existing values', () => {
    const c = { ...make({ membersCanCreate: false, membersCanEditOthers: true }), limits: { maxMembers: 9 }, removedMembers: [{ email: 'a@b.c', removedAt: '2026-01-01T00:00:00Z' }] };
    const n = normalizeConfig(c);
    expect(n.settings).toEqual({ membersCanCreate: false, membersCanEditOthers: true });
    expect(n.limits.maxMembers).toBe(9);
    expect(n.removedMembers).toHaveLength(1);
    expect(n.members[1].role).toBe('admin');
  });
});

describe('pruneRemoved', () => {
  it('drops only entries older than 90 days (exactly 90 stays)', () => {
    expect(REMOVED_RETENTION_DAYS).toBe(90);
    const now = new Date('2026-06-01T00:00:00Z');
    const at = (d: number, extra = 0) => new Date(now.getTime() - d * 86400000 - extra).toISOString();
    const list = [
      { email: 'a@x.com', removedAt: at(89) },
      { email: 'b@x.com', removedAt: at(90) },
      { email: 'c@x.com', removedAt: at(90, 1) },
      { email: 'd@x.com', removedAt: at(200) },
    ];
    expect(pruneRemoved(list, now).map((r) => r.email)).toEqual(['a@x.com', 'b@x.com']);
  });
});

describe('nextFreeColor', () => {
  it('first unused color; cycles when all used', () => {
    expect(nextFreeColor([])).toBe(MEMBER_COLORS[0]);
    expect(nextFreeColor([m('a@x.com', 'member', MEMBER_COLORS[0]), m('b@x.com', 'member', MEMBER_COLORS[2])])).toBe(MEMBER_COLORS[1]);
    const all = MEMBER_COLORS.map((col, i) => m(`${i}@x.com`, 'member', col));
    expect(nextFreeColor(all)).toBe(MEMBER_COLORS[0]);
    expect(nextFreeColor([...all, m('e@x.com', 'member', MEMBER_COLORS[0])])).toBe(MEMBER_COLORS[1]);
  });
});
