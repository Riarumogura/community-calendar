import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import { useNavigate, useParams } from '@solidjs/router';
import { TZDate } from '@date-fns/tz';
import { canEditEvent, formatRange } from '@community-calendar/shared';
import { describeChanges, diffDraft } from '../../domain/diff';
import { draftFromGroupEvent, isEnded, type EventDraft } from '../../domain/eventForm';
import { orderMembers } from '../../domain/members';
import { toGroupEvent, type GroupEvent } from '../../domain/normalize';
import { TZ } from '../../domain/time';
import { AuthExpiredError } from '../../google/calendar';
import { useMonth } from '../../state/monthData';
import { calendarApi, config, relay, session } from '../../state/session';
import { createActionRunner, DELETE_FAILED, removeGroupEvent, updateGroupEvent } from './actions';
import ConfirmDialog from './ConfirmDialog';
import EventForm, { ActionNotice, useDraftMonthEvents } from './EventForm';
import NotifyCheck, { DISCORD_LABEL, EMAIL_LABEL } from './NotifyCheck';

const pad = (n: number) => String(n).padStart(2, '0');

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 変更の保存の確認に出す、知らせ方の注記 */
function saveNote(discord: boolean, email: boolean): string {
  if (discord && email) return '参加者には Google から変更のメールが届き、Discord にもお知らせします。';
  if (discord) return 'Discord にお知らせします（メールは送りません）。';
  if (email) return '参加者には Google から変更のメールが届きます（Discord には投稿しません）。';
  return '保存します（Discord への投稿もメールもしません）。';
}

/** 変更前の比較に使う下書き（参加者は小文字のメール） */
function baseDraft(g: GroupEvent): EventDraft {
  const d = draftFromGroupEvent(g);
  return { ...d, attendeeEmails: d.attendeeEmails.map((e) => e.toLowerCase()) };
}

/** 全体の予定の編集・削除。開くたびに最新の版（ETag）を読み込む */
export default function EditEventPage() {
  const params = useParams<{ id: string }>();
  const navigate = useNavigate();
  const m = useMonth();
  const viewer = () => session()?.email ?? '';
  const members = () => orderMembers(config()?.members ?? [], viewer());
  const nameOf = (email: string) =>
    config()?.members.find((x) => x.email.toLowerCase() === email.toLowerCase())?.name ?? email.split('@')[0];

  const [state, setState] = createSignal<'loading' | 'ready' | 'notFound' | 'error'>('loading');
  const [ev, setEv] = createSignal<GroupEvent>();
  const [draft, setDraft] = createSignal<EventDraft>();
  const [dialog, setDialog] = createSignal<'save' | 'delete' | null>(null);
  const [sendEmail, setSendEmail] = createSignal(false);
  const [notifyDiscord, setNotifyDiscord] = createSignal(false);
  /** 知らせ方（メール・Discord）は確認を開くたびにオフに戻す（前回の選択を覚えない） */
  function openDialog(kind: 'save' | 'delete') {
    setSendEmail(false);
    setNotifyDiscord(false);
    setDialog(kind);
  }
  const before = createMemo(() => {
    const g = ev();
    return g ? baseDraft(g) : undefined;
  });
  const runner = createActionRunner({
    reload: () => void m.reload(),
    done: () => navigate('/'),
    onConflict: () => void load(),
  });
  const eventsByEmail = useDraftMonthEvents(m, () => draft()?.startDate);

  async function load() {
    const c = config();
    if (!c) return;
    try {
      const raw = await calendarApi.getEvent(c.communityCalendarId, safeDecode(params.id));
      if (raw.status === 'cancelled') {
        setState('notFound');
        return;
      }
      const g = toGroupEvent(raw);
      setEv(g);
      setDraft(baseDraft(g));
      setState('ready');
    } catch (e) {
      if (e instanceof AuthExpiredError) runner.askLogin(() => void load());
      else if (e instanceof Error && /^Calendar API (404|410)\b/.test(e.message)) setState('notFound');
      else {
        console.warn('event: load failed', e);
        setState('error');
      }
    }
  }
  void load();

  const deps = () => ({ api: calendarApi, relay, config: config()! });
  const currentChoice = () => ({ sendEmail: sendEmail(), notifyDiscord: notifyDiscord() });

  function save() {
    const g = ev();
    const d = draft();
    setDialog(null);
    if (!g || !d) return;
    const actor = viewer();
    const choice = currentChoice();
    void runner.run(() => updateGroupEvent(deps(), g, d, actor, choice));
  }

  function remove() {
    const g = ev();
    setDialog(null);
    if (!g) return;
    const choice = currentChoice();
    void runner.run(() => removeGroupEvent(deps(), g, choice), DELETE_FAILED);
  }

  const back = () => navigate('/');
  const ended = () => {
    const g = ev();
    return !!g && isEnded(g, new Date());
  };
  const canEdit = () => {
    const c = config();
    const g = ev();
    return !!c && !!g && canEditEvent(c, viewer(), g.creatorEmail);
  };
  const readOnly = () => ended() || !canEdit() || !!ev()?.allDay;
  const readOnlyReason = () => {
    if (ended()) return '終わった予定は編集できません';
    if (!canEdit()) return 'この予定を変更する権限がありません';
    return '終日の予定はこのアプリでは編集できません。Google カレンダーで変更してください';
  };
  const changes = () => {
    const b = before();
    const d = draft();
    return b && d ? describeChanges(diffDraft(b, { ...d, title: d.title.trim() }), nameOf) : [];
  };

  return (
    <main class="ev">
      <header class="ev__head">
        <button type="button" class="ev__back" onClick={back}>
          {readOnly() || state() !== 'ready' ? '戻る' : 'キャンセル'}
        </button>
        <h1>{readOnly() ? '予定' : '予定を編集'}</h1>
      </header>
      <Switch>
        <Match when={state() === 'notFound'}>
          <p class="error" role="alert">
            この予定は見つかりません（削除された可能性があります）
          </p>
        </Match>
        <Match when={state() === 'error'}>
          <p class="error" role="alert">
            予定を読み込めませんでした{' '}
            <button type="button" onClick={() => void load()}>
              もう一度試す
            </button>
          </p>
        </Match>
        <Match when={state() === 'loading'}>
          <p class="ev-status" role="status">
            読み込み中…
          </p>
          <ActionNotice runner={runner} />
        </Match>
        <Match when={state() === 'ready' && ev()}>
          {(g) => (
            <>
              <div class="ev-tags">
                <span class="ev-tag">全体の予定</span>
                <Show when={ended()}>
                  <span class="ev-tag ev-tag--ended">終了</span>
                </Show>
              </div>
              <Meta ev={g()} nameOf={nameOf} />
              <Show
                when={!readOnly()}
                fallback={
                  <>
                    <ReadOnlyView ev={g()} nameOf={nameOf} reason={readOnlyReason()} />
                    <ActionNotice runner={runner} />
                  </>
                }
              >
                <EventForm
                  draft={draft()!}
                  onChange={setDraft}
                  members={members()}
                  eventsByEmail={eventsByEmail()}
                  excludeICalUID={g().iCalUID}
                  before={before()}
                  submitLabel="変更を保存"
                  onSubmit={() => openDialog('save')}
                  disabled={runner.busy()}
                >
                  <ActionNotice runner={runner} />
                </EventForm>
              </Show>
              <Show when={canEdit()}>
                <button type="button" class="ev-delete" disabled={runner.busy()} onClick={() => openDialog('delete')}>
                  全員の予定から削除
                </button>
              </Show>
              <Show when={dialog() === 'save'}>
                <ConfirmDialog
                  title={`「${g().title}」の変更を保存しますか？`}
                  confirmLabel="保存する"
                  onConfirm={save}
                  onCancel={() => setDialog(null)}
                >
                  <ul>
                    <For each={changes()}>{(c) => <li>{c}</li>}</For>
                  </ul>
                  <NotifyCheck label={DISCORD_LABEL} checked={notifyDiscord()} onChange={setNotifyDiscord} />
                  <NotifyCheck label={EMAIL_LABEL} checked={sendEmail()} onChange={setSendEmail} />
                  <p class="ev-dialog__note">{saveNote(notifyDiscord(), sendEmail())}</p>
                </ConfirmDialog>
              </Show>
              <Show when={dialog() === 'delete'}>
                <ConfirmDialog
                  title={`『${g().title}』を全員の予定から削除しますか？ 参加者の Google カレンダーからこの予定が消えます。元に戻せません。`}
                  confirmLabel="削除する"
                  danger
                  onConfirm={remove}
                  onCancel={() => setDialog(null)}
                >
                  <NotifyCheck label={DISCORD_LABEL} checked={notifyDiscord()} onChange={setNotifyDiscord} />
                  <NotifyCheck label={EMAIL_LABEL} checked={sendEmail()} onChange={setSendEmail} />
                </ConfirmDialog>
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </main>
  );
}

function Meta(props: { ev: GroupEvent; nameOf: (email: string) => string }) {
  const updated = () => {
    const t = new TZDate(props.ev.updated.getTime(), TZ);
    return `${t.getMonth() + 1}/${t.getDate()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
  };
  return (
    <p class="ev-meta">
      <span>作成: {props.nameOf(props.ev.creatorEmail)}</span>
      <span>
        最終更新: {props.nameOf(props.ev.updatedBy ?? props.ev.creatorEmail)} {updated()}
      </span>
    </p>
  );
}

/** 編集できない予定の内容と、その理由 */
function ReadOnlyView(props: { ev: GroupEvent; nameOf: (email: string) => string; reason: string }) {
  return (
    <>
      <dl class="ev-ro">
        <dt>タイトル</dt>
        <dd>{props.ev.title}</dd>
        <dt>日時</dt>
        <dd>{formatRange(props.ev.start, props.ev.end)}</dd>
        <dt>参加</dt>
        <dd>{props.ev.attendees.map((a) => props.nameOf(a.email)).join('・')}</dd>
      </dl>
      <p class="ev-info">{props.reason}</p>
    </>
  );
}
