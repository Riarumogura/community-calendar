import { For } from 'solid-js';

/** 色の凡例（メンバーの色＋全体の予定の赤） */
export default function Legend(props: { members: { name: string; color: string }[]; groupColor: string }) {
  const items = () => [...props.members.map((m) => ({ name: m.name, color: m.color })), { name: '全体の予定', color: props.groupColor }];
  return (
    <ul class="legend" aria-label="色の凡例">
      <For each={items()}>
        {(it) => (
          <li>
            <span class="legend__sw" style={{ 'background-color': it.color }} aria-hidden="true" />
            {it.name}
          </li>
        )}
      </For>
    </ul>
  );
}
