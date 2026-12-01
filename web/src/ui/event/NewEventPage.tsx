import { createSignal } from 'solid-js';
import { useNavigate, useSearchParams } from '@solidjs/router';
import type { EventDraft } from '../../domain/eventForm';
import { orderMembers } from '../../domain/members';
import { jstDateKey } from '../../domain/time';
import { useMonth } from '../../state/monthData';
import { calendarApi, config, relay, session } from '../../state/session';
import { createActionRunner, createGroupEvent } from './actions';
import EventForm, { ActionNotice, isDateKey, useDraftMonthEvents } from './EventForm';
import SendEmailCheck from './SendEmailCheck';

/** 全体の予定を作る。?date=YYYY-MM-DD があればその日、無ければ今日（JST） */
export default function NewEventPage() {
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const m = useMonth();
  const viewer = () => session()?.email ?? '';
  const members = () => orderMembers(config()?.members ?? [], viewer());

  const raw = search.date;
  const date = Array.isArray(raw) ? raw[0] : raw;
  const [draft, setDraft] = createSignal<EventDraft>({
    title: '',
    date: isDateKey(date) ? date : jstDateKey(new Date()),
    startTime: '19:00',
    endTime: '21:00',
    attendeeEmails: viewer() ? [viewer().toLowerCase()] : [],
  });
  const [sendEmail, setSendEmail] = createSignal(false);
  const eventsByEmail = useDraftMonthEvents(m, () => draft().date);
  const runner = createActionRunner({ reload: () => void m.reload(), done: () => navigate('/') });

  function submit() {
    const c = config();
    if (!c) return;
    const d = draft();
    const actor = viewer();
    const email = sendEmail();
    void runner.run(() => createGroupEvent({ api: calendarApi, relay, config: c }, d, actor, email));
  }

  return (
    <main class="ev">
      <header class="ev__head">
        <button type="button" class="ev__back" onClick={() => navigate('/')}>
          キャンセル
        </button>
        <h1>予定を作る</h1>
      </header>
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
        <SendEmailCheck checked={sendEmail()} onChange={setSendEmail} disabled={runner.busy() || runner.needsLogin()} />
        <ActionNotice runner={runner} />
      </EventForm>
    </main>
  );
}
