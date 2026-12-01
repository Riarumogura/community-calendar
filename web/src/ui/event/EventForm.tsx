import { createEffect, createMemo, For, Show, type JSX } from 'solid-js';
import type { Member } from '@community-calendar/shared';
import { diffDraft } from '../../domain/diff';
import { busyAttendees, toggleAll, validateDraft, type EventDraft } from '../../domain/eventForm';
import { jstDateKey } from '../../domain/time';
import type { CalEvent } from '../../domain/types';
import type { useMonth } from '../../state/monthData';
import Avatar from '../common/Avatar';
import type { ActionRunner } from './actions';
import './event.css';

const REASON_TEXT = {
  title: 'タイトルを入力してください',
  time: '終了時刻は開始時刻より後にしてください',
  attendees: '参加メンバーを1人以上選んでください',
} as const;
const WEEKDAYS = '日月火水木金土';
const lower = (s: string) => s.toLowerCase();

/** 'YYYY-MM-DD' を 'M/D(曜)' に */
export function mdWeekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  return `${m}/${d}(${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
}

/** 実在する 'YYYY-MM-DD' か */
export function isDateKey(s: string | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && jstDateKey(new Date(`${s}T00:00:00+09:00`)) === s;
}

/** 下書きの日の月を読み込み、メンバーの予定を小文字のメールで引けるようにする（予定ありの判定用） */
export function useDraftMonthEvents(m: ReturnType<typeof useMonth>, date: () => string | undefined) {
  createEffect(() => {
    const d = date();
    if (!isDateKey(d)) return;
    const [y, mo] = d.split('-').map(Number);
    m.goTo(y, mo);
  });
  return createMemo(() => {
    const d = date();
    const md = m.data();
    const out: Record<string, CalEvent[]> = {};
    if (!isDateKey(d) || !md || `${md.year}-${String(md.month).padStart(2, '0')}` !== d.slice(0, 7)) return out;
    for (const [email, entry] of Object.entries(md.byMember)) out[lower(email)] = entry.events;
    return out;
  });
}

/** 結果の知らせと、トークン切れのときの［もう一度ログイン］ */
export function ActionNotice(props: { runner: ActionRunner }) {
  return (
    <>
      <Show when={props.runner.needsLogin()}>
        <p class="error ev-notice" role="alert">
          <span>ログインの有効期限が切れました</span>{' '}
          <button type="button" disabled={props.runner.busy()} onClick={() => props.runner.relogin()}>
            もう一度ログイン
          </button>
        </p>
      </Show>
      <Show when={props.runner.message()}>
        {(msg) => (
          <p class="error ev-notice" role="alert">
            {msg()}
          </p>
        )}
      </Show>
    </>
  );
}

/** 予定の作成・編集で共通の入力欄。before を渡すと変えた欄をオレンジの枠で示す */
export default function EventForm(props: {
  draft: EventDraft;
  onChange: (d: EventDraft) => void;
  members: Member[]; // 表示順
  eventsByEmail: Record<string, CalEvent[]>; // キーは小文字のメール
  excludeICalUID?: string;
  before?: EventDraft;
  submitLabel: string;
  onSubmit: () => void;
  disabled?: boolean;
  children?: JSX.Element; // 保存ボタンの上に出す知らせ
}) {
  const set = (patch: Partial<EventDraft>) => props.onChange({ ...props.draft, ...patch });
  const all = () => props.members.map((m) => lower(m.email));
  const selected = createMemo(() => new Set(props.draft.attendeeEmails.map(lower)));
  const isOn = (m: Member) => selected().has(lower(m.email));
  const wasOn = (m: Member) => !!props.before?.attendeeEmails.some((e) => lower(e) === lower(m.email));

  function toggle(m: Member) {
    const e = lower(m.email);
    set({
      attendeeEmails: isOn(m)
        ? props.draft.attendeeEmails.filter((x) => lower(x) !== e)
        : [...props.draft.attendeeEmails, e],
    });
  }

  function toggleEveryone() {
    const everyone = all();
    const cur = props.draft.attendeeEmails.map(lower);
    const others = cur.filter((e) => !everyone.includes(e)); // メンバー以外のゲストは残す
    set({ attendeeEmails: [...toggleAll(cur.filter((e) => everyone.includes(e)), everyone), ...others] });
  }

  // 外しているメンバーにも「この時間に予定あり」を出す（選ぶときの判断材料）
  const busy = createMemo(
    () => new Set(busyAttendees({ ...props.draft, attendeeEmails: all() }, props.eventsByEmail, props.excludeICalUID)),
  );
  const busyNames = () => props.members.filter((m) => isOn(m) && busy().has(lower(m.email))).map((m) => m.name);

  const validity = () => validateDraft(props.draft);
  const invalidText = () => {
    const v = validity();
    return v.ok ? undefined : REASON_TEXT[v.reason];
  };
  const changed = () => !props.before || diffDraft(props.before, { ...props.draft, title: props.draft.title.trim() }).length > 0;
  const titleChanged = () => !!props.before && props.draft.title.trim() !== props.before.title;
  const dateChanged = () => !!props.before && props.draft.date !== props.before.date;
  const startChanged = () => !!props.before && props.draft.startTime !== props.before.startTime;
  const endChanged = () => !!props.before && props.draft.endTime !== props.before.endTime;
  const timeChanged = () => startChanged() || endChanged();
  const allOn = () => all().length > 0 && all().every((e) => selected().has(e));

  return (
    <div class="ev-form">
      <label class="field">
        <span class="ev-label">タイトル</span>
        <input
          type="text"
          classList={{ 'is-changed': titleChanged() }}
          value={props.draft.title}
          onInput={(e) => set({ title: e.currentTarget.value })}
        />
      </label>
      <Show when={titleChanged()}>
        <p class="ev-before">変更前: {props.before!.title}</p>
      </Show>

      <label class="field">
        <span class="ev-label">日付</span>
        <input
          type="date"
          classList={{ 'is-changed': dateChanged() }}
          value={props.draft.date}
          onInput={(e) => set({ date: e.currentTarget.value })}
        />
      </label>
      <Show when={dateChanged()}>
        <p class="ev-before">変更前: {mdWeekday(props.before!.date)}</p>
      </Show>

      <div class="ev-times">
        <label class="field">
          <span class="ev-label">開始</span>
          <input
            type="time"
            step="300"
            classList={{ 'is-changed': startChanged() }}
            value={props.draft.startTime}
            onInput={(e) => set({ startTime: e.currentTarget.value })}
          />
        </label>
        <label class="field">
          <span class="ev-label">終了</span>
          <input
            type="time"
            step="300"
            classList={{ 'is-changed': endChanged() }}
            value={props.draft.endTime}
            onInput={(e) => set({ endTime: e.currentTarget.value })}
          />
        </label>
      </div>
      <Show when={timeChanged()}>
        <p class="ev-before">
          変更前: {props.before!.startTime}–{props.before!.endTime}
        </p>
      </Show>

      <div class="ev-label">参加メンバー</div>
      <button type="button" class="ev-all" classList={{ 'is-on': allOn() }} onClick={toggleEveryone}>
        全員参加
      </button>
      <ul class="ev-members">
        <For each={props.members}>
          {(m) => (
            <li>
              <label class="ev-member">
                <input type="checkbox" aria-label={m.name} checked={isOn(m)} onChange={() => toggle(m)} />
                <Avatar name={m.name} color={m.color} pictureUrl={m.pictureUrl} size={28} />
                <span class="ev-member__name">{m.name}</span>
                <span class="ev-member__tags">
                  <Show when={props.before && isOn(m) && !wasOn(m)}>
                    <span class="ev-badge ev-badge--add">追加</span>
                  </Show>
                  <Show when={props.before && !isOn(m) && wasOn(m)}>
                    <span class="ev-badge ev-badge--rm">外す</span>
                  </Show>
                  <Show when={busy().has(lower(m.email))}>
                    <span class="ev-badge ev-badge--busy">この時間に予定あり</span>
                  </Show>
                </span>
              </label>
            </li>
          )}
        </For>
      </ul>
      <Show when={busyNames().length > 0}>
        <div class="ev-alert">
          <For each={busyNames()}>
            {(name) => (
              <p>
                {name}はこの時間に予定があります。このまま作成すると、予定が重なった状態で追加されます（既存の予定は消えません）
              </p>
            )}
          </For>
        </div>
      </Show>

      <Show when={invalidText()}>{(t) => <p class="ev-hint">{t()}</p>}</Show>
      {props.children}
      <button
        type="button"
        class="primary ev-submit"
        disabled={props.disabled || !validity().ok || !changed()}
        onClick={() => props.onSubmit()}
      >
        {props.submitLabel}
      </button>
    </div>
  );
}
