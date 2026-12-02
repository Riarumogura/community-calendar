import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { TZDate } from '@date-fns/tz';
import { can, GROUP_COLOR, type Member } from '@community-calendar/shared';
import { orderMembers } from '../../domain/members';
import { jstAt, jstDateKey, jstDayStart, TZ } from '../../domain/time';
import type { CalEvent } from '../../domain/types';
import { AuthExpiredError } from '../../google/calendar';
import { useMonth } from '../../state/monthData';
import ReloadButton from '../common/ReloadButton';
import { config, session } from '../../state/session';
import Avatar from '../common/Avatar';
import { layoutColumn } from './layout';
import './day.css';

export const HOUR_PX = 48;
const MIN_EVENT_PX = 20;
const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

/** 'YYYY-MM-DD' を JST のその日の 0:00 に。実在しない日付は null */
function parseDate(key: string | undefined): Date | null {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const d = new Date(`${key}T00:00:00+09:00`);
  return Number.isNaN(d.getTime()) || jstDateKey(d) !== key ? null : d;
}

/** 日の詳細。メンバーごとの列に分けた 1 日の時間軸 */
export default function DayPage(props: { onAuthExpired: () => void }) {
  const params = useParams<{ date: string }>();
  const navigate = useNavigate();
  const m = useMonth();
  const day = createMemo(() => parseDate(params.date));
  const viewer = () => session()?.email ?? '';
  const canCreate = () => {
    const c = config();
    return !!c && can(c, viewer(), 'createEvent');
  };
  const members = () => orderMembers(config()?.members ?? [], viewer());
  const groupColor = () => config()?.groupColor || GROUP_COLOR;
  const authExpired = () => m.error() instanceof AuthExpiredError;

  createEffect(() => {
    const d = day();
    if (!d) return;
    const t = new TZDate(d.getTime(), TZ);
    m.goTo(t.getFullYear(), t.getMonth() + 1);
  });
  createEffect(() => {
    if (authExpired()) props.onAuthExpired();
  });

  // この日の月のデータが読めているときだけ表示する
  const data = () => {
    const d = day();
    const md = m.data();
    if (!d || !md) return undefined;
    const t = new TZDate(d.getTime(), TZ);
    return md.year === t.getFullYear() && md.month === t.getMonth() + 1 ? md : undefined;
  };

  const back = () => navigate('/');

  return (
    <main class="day">
      <Show
        when={day()}
        fallback={
          <>
            <p class="error" role="alert">日付が正しくありません</p>
            <div class="actions">
              <button type="button" onClick={back}>戻る</button>
            </div>
          </>
        }
      >
        {(d) => {
          const t = () => new TZDate(d().getTime(), TZ);
          return (
            <>
              <header class="day__head">
                <button type="button" class="day__back" onClick={back}>戻る</button>
                <h1>
                  {t().getMonth() + 1}月{t().getDate()}日({DOW[t().getDay()]})
                </h1>
                <span class="day__tools">
                  <ReloadButton onClick={() => void m.reload()} busy={m.loading()} />
                </span>
              </header>
              <Show
                when={data()}
                fallback={
                  <Show
                    when={m.error() !== undefined && !authExpired()}
                    fallback={<p class="day__status" role="status">読み込み中…</p>}
                  >
                    <p class="error" role="alert">
                      予定を読み込めませんでした{' '}
                      <button type="button" onClick={() => void m.reload()}>もう一度試す</button>
                    </p>
                  </Show>
                }
              >
                {(md) => (
                  <Timeline day={d()} members={members()} byMember={md().byMember} groupColor={groupColor()} />
                )}
              </Show>
              <Show when={canCreate()}>
                <button
                  type="button"
                  class="day__create primary"
                  onClick={() => navigate(`/event/new?date=${jstDateKey(d())}`)}
                >
                  ＋ 予定を作る
                </button>
              </Show>
            </>
          );
        }}
      </Show>
    </main>
  );
}

function Timeline(props: {
  day: Date;
  members: Member[];
  byMember: Record<string, { events: CalEvent[]; error: boolean }>;
  groupColor: string;
}) {
  const [now, setNow] = createSignal(new Date());
  const timer = setInterval(() => setNow(new Date()), 60_000);
  onCleanup(() => clearInterval(timer));
  let scroller!: HTMLDivElement;
  onMount(() => {
    scroller.scrollTop = 7 * HOUR_PX;
  });

  const isToday = () => jstDateKey(now()) === jstDateKey(props.day);
  const nowTop = () => ((now().getTime() - jstDayStart(props.day).getTime()) / 60_000 / 60) * HOUR_PX;
  const cols = () => ({ 'grid-template-columns': `34px repeat(${props.members.length}, minmax(0, 1fr))` });

  return (
    <div class="day__scroll" ref={scroller}>
      <div class="day-head" style={cols()}>
        <div class="day-head__axis">終日</div>
        <For each={props.members}>
          {(mem) => (
            <div class="day-head__cell" data-member={mem.name}>
              <div class="day-head__who">
                <Avatar name={mem.name} color={mem.color} pictureUrl={mem.pictureUrl} size={24} />
                <span class="day-head__name">{mem.name}</span>
              </div>
              <AllDay events={allDayOf(props.byMember[mem.email]?.events ?? [], props.day)} member={mem} />
            </div>
          )}
        </For>
      </div>
      <div class="day-body" style={{ ...cols(), height: `${24 * HOUR_PX}px` }}>
        <div class="day-axis">
          <For each={HOURS}>
            {(h) => (
              <span class="day-axis__h" style={{ top: `${h * HOUR_PX}px` }}>
                {h}
              </span>
            )}
          </For>
        </div>
        <For each={props.members}>
          {(mem) => <Column day={props.day} member={mem} entry={props.byMember[mem.email]} groupColor={props.groupColor} />}
        </For>
        <Show when={isToday()}>
          <div class="day-now" style={{ top: `${nowTop()}px` }} aria-label="現在時刻" />
        </Show>
      </div>
    </div>
  );
}

function visibleOf(events: CalEvent[]): CalEvent[] {
  // 本人が「いいえ」と返事した個人の予定は出さない。全体の予定は薄く出す
  return events.filter((e) => !(e.declined && !e.group));
}

function allDayOf(events: CalEvent[], day: Date): CalEvent[] {
  const s = jstDayStart(day).getTime();
  const e = jstAt(day, 24).getTime();
  return visibleOf(events).filter((x) => x.allDay && x.start.getTime() < e && x.end.getTime() > s);
}

function AllDay(props: { events: CalEvent[]; member: Member }) {
  return (
    <Show when={props.events.length > 0}>
      <ul class="day-col__allday" aria-label="終日">
        <For each={props.events}>
          {(e) => (
            <li class="day-ev day-ev--allday" classList={{ 'day-ev--free': !e.busy }} style={{ '--ev-color': props.member.color }}>
              {e.title ?? '予定あり'}
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}

function Column(props: {
  day: Date;
  member: Member;
  entry: { events: CalEvent[]; error: boolean } | undefined;
  groupColor: string;
}) {
  const navigate = useNavigate();
  const placed = () =>
    layoutColumn(
      visibleOf(props.entry?.events ?? []).filter((e) => !e.allDay),
      props.day,
    );
  return (
    <section class="day-col" classList={{ 'day-col--error': !!props.entry?.error }} data-member={props.member.name} aria-label={props.member.name}>
      <Show when={props.entry?.error}>
        <span class="day-col__error">読み込めません</span>
      </Show>
      <For each={placed()}>
        {(p) => {
          const e = p.event;
          const style = () => ({
            top: `${(p.top / 60) * HOUR_PX}px`,
            height: `${Math.max((p.height / 60) * HOUR_PX, MIN_EVENT_PX)}px`,
            left: `${(p.lane / p.lanes) * 100}%`,
            width: `${100 / p.lanes}%`,
            '--ev-color': e.group ? props.groupColor : props.member.color,
          });
          const body = (
            <>
              <span class="day-ev__title">{e.title ?? '予定あり'}</span>
              <span class="day-ev__time">
                {fmt(p.top)}–{fmt(p.top + p.height)}
              </span>
            </>
          );
          const cls = () => ({
            'day-ev--free': !e.busy,
            'day-ev--declined': e.group && e.declined,
          });
          return e.group ? (
            <button
              type="button"
              class="day-ev day-ev--group"
              classList={cls()}
              style={style()}
              onClick={() => navigate(`/event/${encodeURIComponent(e.id)}`)}
            >
              {body}
            </button>
          ) : (
            <div class="day-ev" classList={cls()} style={style()}>
              {body}
            </div>
          );
        }}
      </For>
    </section>
  );
}
