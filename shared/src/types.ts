export type Member = { email: string; name: string; color: string; calendarIds: string[]; pictureUrl?: string };
export type CommunityConfig = {
  name: string; ownerEmail: string; communityCalendarId: string;
  groupColor: string; members: Member[]; createdAt: string; // ISO
};
export type GroupEventSummary = { title: string; start: string; end: string; attendeeEmails: string[] }; // start/end は ISO
export type NotifyPayload =
  | { kind: 'created'; event: GroupEventSummary }
  | { kind: 'updated'; before: GroupEventSummary; after: GroupEventSummary }
  | { kind: 'deleted'; event: GroupEventSummary };
export const MEMBER_COLORS = ['#4f7cff', '#2fb67c', '#f2994a', '#c45ad8'] as const;
export const GROUP_COLOR = '#e5484d';
