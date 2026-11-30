import { For, Show } from 'solid-js';
import { GROUP_COLOR } from '@community-calendar/shared';
import { classifyDay } from '../../domain/slots';
import { SLOTS, type CalEvent, type SlotKey, type SlotState } from '../../domain/types';

const SLOT_LABEL: Record<SlotKey, string> = { morning: '朝', noon: '昼', evening: '夕', night: '夜' };
const STATE_LABEL: Record<SlotState, string> = {
  busy: '予定あり',
  partial: '一部空き',
  free: '空き',
  group: '全体の予定',
};

/** '#4f7cff' → 'rgba(79, 124, 255, 0.3)'（一部空きの薄塗り） */
export function tint(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h.slice(0, 6);
  const n = Number.parseInt(full, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** 1人分・1日分の横長の長方形。線で 朝・昼・夕・夜 に区切り、空き具合で塗る */
export default function MemberBar(props: {
  name: string;
  color: string;
  events: CalEvent[];
  day: Date;
  error: boolean;
  groupColor?: string;
}) {
  const states = () => classifyDay(props.events, props.day);
  const fill = (s: SlotState) => {
    if (s === 'busy') return props.color;
    if (s === 'partial') return tint(props.color, 0.3);
    if (s === 'group') return props.groupColor ?? GROUP_COLOR;
    return '#ffffff';
  };
  const label = () =>
    props.error
      ? `${props.name}：読み込めません`
      : `${props.name}：${SLOTS.map((s, i) => `${SLOT_LABEL[s.key]} ${STATE_LABEL[states()[i]]}`).join('・')}`;

  return (
    <span class="member-bar" role="img" aria-label={label()}>
      <span class="member-bar__ini" aria-hidden="true">
        {Array.from(props.name)[0] ?? ''}
      </span>
      <span class="member-bar__rect" classList={{ 'member-bar__rect--error': props.error }}>
        <Show when={!props.error}>
          <For each={SLOTS}>
            {(slot, i) => (
              <span
                class="member-bar__seg"
                data-slot={slot.key}
                data-state={states()[i()]}
                style={{ 'background-color': fill(states()[i()]) }}
              />
            )}
          </For>
        </Show>
      </span>
    </span>
  );
}
