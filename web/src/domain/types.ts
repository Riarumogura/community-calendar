export type SlotKey = 'morning' | 'noon' | 'evening' | 'night';

export const SLOTS: { key: SlotKey; startHour: number; endHour: number }[] = [
  { key: 'morning', startHour: 6, endHour: 11 },
  { key: 'noon', startHour: 11, endHour: 16 },
  { key: 'evening', startHour: 16, endHour: 19 },
  { key: 'night', startHour: 19, endHour: 24 },
];

export type SlotState = 'free' | 'partial' | 'busy' | 'group';

export type CalEvent = {
  id: string;
  iCalUID: string;
  calendarId: string;
  title: string | null; // null = 非公開でタイトルが読めない
  start: Date;
  end: Date; // 終日予定では Google の排他的な終了日（JST 0:00）
  allDay: boolean;
  busy: boolean; // transparency が opaque（既定）なら true
  declined: boolean; // 本人が「いいえ」と返事した招待
  group: boolean; // 共有カレンダーの全体の予定
};
