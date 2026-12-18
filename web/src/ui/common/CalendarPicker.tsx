import { For } from 'solid-js';

/** 空きの判定に使うカレンダーの選択（チェックボックスの一覧） */
export default function CalendarPicker(props: {
  calendars: { id: string; summary: string; primary: boolean }[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  function toggle(id: string, on: boolean) {
    const set = new Set(props.selected);
    if (on) set.add(id);
    else set.delete(id);
    // 一覧の並び順で返す
    props.onChange(props.calendars.filter((c) => set.has(c.id)).map((c) => c.id));
  }
  return (
    <For each={props.calendars}>
      {(c) => (
        <label class="check">
          <input
            type="checkbox"
            checked={props.selected.includes(c.id)}
            onChange={(e) => toggle(c.id, e.currentTarget.checked)}
          />
          <span>{c.primary ? `${c.summary}（メイン）` : c.summary}</span>
        </label>
      )}
    </For>
  );
}
