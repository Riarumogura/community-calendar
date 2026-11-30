import { createSignal, onCleanup } from 'solid-js';
import { TZDate } from '@date-fns/tz';
import type { CommunityConfig } from '@community-calendar/shared';
import { eventsForMember, toCalEvent, toGroupEvent, type GroupEvent } from '../domain/normalize';
import { TZ, jstAt, jstDateKey, monthGrid } from '../domain/time';
import type { CalEvent } from '../domain/types';
import { AuthExpiredError, type createCalendarApi } from '../google/calendar';
import { calendarApi, config } from './session';

export type MonthData = {
  year: number;
  month: number; // 1–12
  days: Date[];
  byMember: Record<string, { events: CalEvent[]; error: boolean }>; // error = 読み込めなかった
  groups: GroupEvent[]; // その月の全体の予定（開始順）
  groupsError?: true; // 共有カレンダーを読めなかった
};

export type MonthApi = Pick<ReturnType<typeof createCalendarApi>, 'listEvents'>;

const pad = (n: number) => String(n).padStart(2, '0');

/** 表示範囲（monthGrid の全日）の予定を、共有カレンダーと各メンバーのカレンダーから並行して読む */
export async function loadMonth(api: MonthApi, config: CommunityConfig, year: number, month: number): Promise<MonthData> {
  const days = monthGrid(year, month);
  const timeMin = days[0];
  const timeMax = jstAt(days[days.length - 1], 24);

  const sharedP = api.listEvents(config.communityCalendarId, timeMin, timeMax);
  const memberPs = config.members.map((m) =>
    Promise.all(
      m.calendarIds.map(async (calendarId) =>
        (await api.listEvents(calendarId, timeMin, timeMax))
          .map((e) => toCalEvent(e, calendarId, { group: false, selfEmail: m.email }))
          .filter((e): e is CalEvent => e !== null),
      ),
    ).then((lists) => lists.flat()),
  );
  const [shared, ...members] = await Promise.allSettled([sharedP, ...memberPs]);

  for (const r of [shared, ...members]) {
    if (r.status === 'rejected' && r.reason instanceof AuthExpiredError) throw r.reason;
  }

  const allGroups = shared.status === 'fulfilled' ? shared.value.map(toGroupEvent) : [];
  const byMember: MonthData['byMember'] = {};
  config.members.forEach((m, i) => {
    const r = members[i] as PromiseSettledResult<CalEvent[]>;
    if (r.status === 'rejected') console.warn('month: member calendar failed', m.email, r.reason);
    byMember[m.email] =
      r.status === 'fulfilled'
        ? { events: eventsForMember(r.value, allGroups, m.email), error: false }
        : { events: [], error: true };
  });

  const prefix = `${year}-${pad(month)}-`;
  const groups = allGroups
    .filter((g) => jstDateKey(g.start).startsWith(prefix))
    .sort((a, b) => a.start.getTime() - b.start.getTime());

  const data: MonthData = { year, month, days, byMember, groups };
  if (shared.status === 'rejected') {
    console.warn('month: shared calendar failed', shared.reason);
    data.groupsError = true;
  }
  return data;
}

// 月表示・日の詳細・予定の作成/変更で同じ状態を使うため、モジュールで1つだけ持つ
type YM = { year: number; month: number };
const [ym, setYm] = createSignal<YM | null>(null);
const [data, setData] = createSignal<MonthData | undefined>();
const [loading, setLoading] = createSignal(false);
const [error, setError] = createSignal<unknown>();
let seq = 0;
let visibleListeners = 0;

/** 一覧の行を押したときに赤枠にする日（'YYYY-MM-DD'） */
export const [highlightedDate, setHighlightedDate] = createSignal<string | null>(null);

function currentYm(): YM {
  const t = new TZDate(Date.now(), TZ);
  return { year: t.getFullYear(), month: t.getMonth() + 1 };
}

async function reload(): Promise<void> {
  const c = config();
  const target = ym();
  if (!c || !target) return;
  const mine = ++seq;
  setLoading(true);
  try {
    const d = await loadMonth(calendarApi, c, target.year, target.month);
    if (mine !== seq) return;
    setData(d);
    setError(undefined);
  } catch (e) {
    if (mine !== seq) return;
    setError(e);
  } finally {
    if (mine === seq) setLoading(false);
  }
}

function shift(delta: number) {
  const cur = ym() ?? currentYm();
  const i = cur.year * 12 + (cur.month - 1) + delta;
  setYm({ year: Math.floor(i / 12), month: (i % 12) + 1 });
  void reload();
}

/** 日の詳細で、読み込んでいる月と違う月の日を開いたときにその月へ移る */
function goTo(year: number, month: number) {
  const cur = ym();
  if (cur && cur.year === year && cur.month === month) return;
  setYm({ year, month });
  void reload();
}

function onVisibility() {
  if (document.visibilityState === 'visible') void reload();
}

/** ログアウト・アカウント切り替えで前の人の予定を残さない */
export function resetMonth(): void {
  seq += 1;
  setYm(null);
  setData(undefined);
  setLoading(false);
  setError(undefined);
  setHighlightedDate(null);
}

/** 使い始めた時点で読み込む。アプリを前面に戻したときにも読み直す */
export function useMonth() {
  if (!ym()) setYm(currentYm());
  void reload();

  if (visibleListeners++ === 0) document.addEventListener('visibilitychange', onVisibility);
  onCleanup(() => {
    if (--visibleListeners === 0) document.removeEventListener('visibilitychange', onVisibility);
  });

  return {
    data,
    year: () => (ym() ?? currentYm()).year,
    month: () => (ym() ?? currentYm()).month,
    loading,
    error,
    prev: () => shift(-1),
    next: () => shift(1),
    goTo,
    reload,
  };
}
