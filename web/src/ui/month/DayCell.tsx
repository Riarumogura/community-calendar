import { For } from 'solid-js';
import { TZDate } from '@date-fns/tz';
import type { Member } from '@community-calendar/shared';
import type { MonthData } from '../../state/monthData';
import { TZ } from '../../domain/time';
import MemberBar from './MemberBar';

/** 月表示の1日分。日付と、メンバーごとの長方形（並びは orderMembers 済み）。押すと日の詳細へ */
export default function DayCell(props: {
  day: Date;
  inMonth: boolean;
  today: boolean;
  highlighted: boolean;
  members: Member[];
  byMember: MonthData['byMember'];
  groupColor: string;
  onOpen: () => void;
}) {
  const t = () => new TZDate(props.day.getTime(), TZ);
  const dow = () => t().getDay();
  const num = () => (t().getDate() === 1 ? `${t().getMonth() + 1}/1` : String(t().getDate()));
  return (
    <button
      type="button"
      class="day-cell"
      classList={{
        'day-cell--out': !props.inMonth,
        'day-cell--today': props.today,
        'day-cell--hl': props.highlighted,
      }}
      aria-label={`${t().getMonth() + 1}月${t().getDate()}日${props.today ? '（今日）' : ''}`}
      onClick={() => props.onOpen()}
    >
      <span class="day-cell__num" classList={{ sun: dow() === 0, sat: dow() === 6 }}>
        {num()}
      </span>
      <For each={props.members}>
        {(m) => {
          const entry = () => props.byMember[m.email] ?? { events: [], error: false };
          return (
            <MemberBar
              name={m.name}
              color={m.color}
              events={entry().events}
              day={props.day}
              error={entry().error}
              groupColor={props.groupColor}
            />
          );
        }}
      </For>
    </button>
  );
}
