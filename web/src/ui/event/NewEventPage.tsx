import { createSignal, Show } from 'solid-js';
import { can } from '@community-calendar/shared';
import { useNavigate, useSearchParams } from '@solidjs/router';
import type { EventDraft } from '../../domain/eventForm';
import { orderMembers } from '../../domain/members';
import { jstDateKey } from '../../domain/time';
import { useMonth } from '../../state/monthData';
import { calendarApi, config, relay, session } from '../../state/session';
import { createActionRunner, createGroupEvent } from './actions';
import EventForm, { ActionNotice, isDateKey, useDraftMonthEvents } from './EventForm';
import NotifyCheck, { DISCORD_LABEL, EMAIL_LABEL } from './NotifyCheck';

/** 全体の予定を作る。?date=YYYY-MM-DD があればその日、無ければ今日（JST） */
export default function NewEventPage() {
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const m = useMonth();
  const viewer = () => session()?.email ?? '';
  const allowed = () => {
    const c = config();
    return !!c && can(c, viewer(), 'createEvent');
  };
  const members = () => orderMembers(config()?.members ?? [], viewer());

  const raw = search.date;
  const date = Array.isArray(raw) ? raw[0] : raw;
  const initialDate = isDateKey(date) ? date : jstDateKey(new Date());
  const [draft, setDraft] = createSignal<EventDraft>({
    title: '',
    startDate: initialDate,
    startTime: '19:00',
    endDate: initialDate,
    endTime: '21:00',
    attendeeEmails: viewer() ? [viewer().toLowerCase()] : [],
  });
  const [sendEmail, setSendEmail] = createSignal(false);
  const [notifyDiscord, setNotifyDiscord] = createSignal(false);
  const eventsByEmail = useDraftMonthEvents(m, () => draft().startDate);
  const runner = createActionRunner({ reload: () => void m.reload(), done: () => navigate('/') });

  function submit() {
    const c = config();
    if (!c) return;
    const d = draft();
    const actor = viewer();
    const choice = { sendEmail: sendEmail(), notifyDiscord: notifyDiscord() };
    void runner.run(() => createGroupEvent({ api: calendarApi, relay, config: c }, d, actor, choice));
  }

  return (
    <main class="ev">
      <header class="ev__head">
        <Show when={allowed()}>
          <button type="button" class="ev__back" onClick={() => navigate('/')}>
            キャンセル
          </button>
        </Show>
        <h1>予定を作る</h1>
      </header>
      <Show
        when={allowed()}
        fallback={
          <>
            <p class="ev-info">予定を作る権限がありません</p>
            <button type="button" onClick={() => navigate('/')}>
              戻る
            </button>
          </>
        }
      >
        <EventForm
          draft={draft()}
          onChange={setDraft}
          members={members()}
          eventsByEmail={eventsByEmail()}
          submitLabel={sendEmail() ? '作成して招待を送る' : '作成する'}
          onSubmit={submit}
          disabled={runner.busy()}
        >
          {/* ［もう一度ログイン］のやり直しは最初に選んだ値で送るので、その間は変えられないようにする */}
          <NotifyCheck
            label={DISCORD_LABEL}
            checked={notifyDiscord()}
            onChange={setNotifyDiscord}
            disabled={runner.busy() || runner.needsLogin()}
          />
          <NotifyCheck
            label={EMAIL_LABEL}
            checked={sendEmail()}
            onChange={setSendEmail}
            disabled={runner.busy() || runner.needsLogin()}
          />
          <ActionNotice runner={runner} />
        </EventForm>
      </Show>
    </main>
  );
}
