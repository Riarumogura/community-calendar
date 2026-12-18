import { createEffect, createMemo, createSignal, For, onCleanup, Show, type JSX } from 'solid-js';
import type { Member } from '@community-calendar/shared';
import { diffDraft } from '../../domain/diff';
import { busyAttendees, draftRange, shiftEndDate, toggleAll, validateDraft, type EventDraft } from '../../domain/eventForm';
import { jstAt, jstDateKey, monthGrid } from '../../domain/time';
import type { CalEvent } from '../../domain/types';
import { loadMemberEvents, monthGridEnd, type MonthData, type useMonth } from '../../state/monthData';
import Avatar from '../common/Avatar';
import type { ActionRunner } from './actions';
import './event.css';

const REASON_TEXT = {
  title: 'タイトルを入力してください',
  time: '終了日時は開始日時より後にしてください',
  attendees: '参加メンバーを1人以上選んでください',
} as const;
const lower = (s: string) => s.toLowerCase();

/** 実在する 'YYYY-MM-DD' か */
export function isDateKey(s: string | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && jstDateKey(new Date(`${s}T00:00:00+09:00`)) === s;
}

/** 月の範囲を越えて追加で読むのは、開始からこの長さまで（終了日に遠い日付が入っても読みすぎない） */
const MAX_LOOKAHEAD_MS = 366 * 24 * 60 * 60 * 1000;

/** 下書きの期間の予定を読み込み、メンバーの予定を小文字のメールで引けるようにする（予定ありの判定用） */
export function useDraftEvents(m: ReturnType<typeof useMonth>, draft: () => EventDraft | undefined) {
  const startDate = () => draft()?.startDate;
  createEffect(() => {
    const d = startDate();
    if (!isDateKey(d)) return;
    const [y, mo] = d.split('-').map(Number);
    m.goTo(y, mo);
  });

  // 開始日の月の表示範囲より後まで続く予定は、その先を追加で読む。時刻だけの変更では読み直さない
  const extraRange = createMemo(
    () => {
      const d = draft();
      const r = d && draftRange(d);
      if (!r || !isDateKey(d.startDate) || r.end <= r.start) return undefined;
      const [y, mo] = d.startDate.split('-').map(Number);
      const from = monthGridEnd(monthGrid(y, mo));
      const to = jstAt(new Date(Math.min(r.end.getTime(), r.start.getTime() + MAX_LOOKAHEAD_MS)), 24);
      return r.end > from ? { from, to } : undefined;
    },
    undefined,
    { equals: (a, b) => a?.from.getTime() === b?.from.getTime() && a?.to.getTime() === b?.to.getTime() },
  );
  const [extra, setExtra] = createSignal<MonthData['byMember']>({});
  createEffect(() => {
    const r = extraRange();
    setExtra({});
    if (!r) return;
    let current = true;
    onCleanup(() => (current = false));
    loadMemberEvents(r.from, r.to).then(
      (byMember) => current && setExtra(byMember),
      (e: unknown) => console.warn('event: load beyond the month failed', e),
    );
  });

  return createMemo(() => {
    const d = startDate();
    const md = m.data();
    const out: Record<string, CalEvent[]> = {};
    if (!isDateKey(d) || !md || `${md.year}-${String(md.month).padStart(2, '0')}` !== d.slice(0, 7)) return out;
    for (const [email, entry] of Object.entries(md.byMember)) {
      out[lower(email)] = [...entry.events, ...(extra()[email]?.events ?? [])];
    }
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
  const diff = createMemo(() =>
    props.before ? diffDraft(props.before, { ...props.draft, title: props.draft.title.trim() }) : [],
  );
  const changed = () => !props.before || diff().length > 0;
  const titleChanged = () => !!props.before && props.draft.title.trim() !== props.before.title;
  const timeBefore = () => diff().find((c) => c.kind === 'time')?.from;

  // 開始日がいったん空になっても、最後に正しかった開始日からのずれで終了日を動かす
  const lastStartDate = createMemo<string>(
    (prev) => (isDateKey(props.draft.startDate) ? props.draft.startDate : prev),
    props.draft.startDate,
  );
  function setStartDate(startDate: string) {
    set(isDateKey(startDate) ? { startDate, endDate: shiftEndDate(lastStartDate(), startDate, props.draft.endDate) } : { startDate });
  }

  const whenInput = (type: 'date' | 'time', label: string, key: 'startDate' | 'startTime' | 'endDate' | 'endTime') => (
    <input
      type={type}
      step={type === 'time' ? '300' : undefined}
      aria-label={label}
      classList={{ 'is-changed': !!props.before && props.draft[key] !== props.before[key] }}
      value={props.draft[key]}
      onInput={(e) => (key === 'startDate' ? setStartDate(e.currentTarget.value) : set({ [key]: e.currentTarget.value }))}
    />
  );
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

      <div class="ev-field">
        <span class="ev-label">開始</span>
        <div class="ev-when">
          {whenInput('date', '開始日', 'startDate')}
          {whenInput('time', '開始時刻', 'startTime')}
        </div>
      </div>
      <div class="ev-field">
        <span class="ev-label">終了</span>
        <div class="ev-when">
          {whenInput('date', '終了日', 'endDate')}
          {whenInput('time', '終了時刻', 'endTime')}
        </div>
      </div>
      <Show when={timeBefore()}>{(t) => <p class="ev-before">変更前: {t()}</p>}</Show>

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
