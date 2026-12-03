import { createSignal, onMount, Show } from 'solid-js';
import { AuthExpiredError } from '../../google/calendar';
import { ensureSharing } from '../../google/sharing';
import { calendarApi, config, relay, session, applyConfig } from '../../state/session';
import CalendarPicker from '../common/CalendarPicker';

const NAME_MAX = 40;
const SAVE_FAILED = '保存できませんでした。もう一度お試しください';

type Owned = { id: string; summary: string; primary: boolean }[];

/** 自分の名前と、空きの判定に使うカレンダー */
export default function MySettings(props: { onAuthExpired: () => void }) {
  const me = () => (session()?.email ?? '').toLowerCase();
  const mine = () => config()?.members.find((m) => m.email.toLowerCase() === me());
  const [name, setName] = createSignal(mine()?.name ?? '');
  const [selected, setSelected] = createSignal<string[]>(mine()?.calendarIds ?? []);
  const [calendars, setCalendars] = createSignal<Owned | null>(null);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal<{ text: string; error: boolean } | null>(null);

  onMount(async () => {
    try {
      // コミュニティ共有カレンダーは個人の予定ではないので選ばせない
      const list = (await calendarApi.listOwnedCalendars()).filter((c) => c.id !== config()?.communityCalendarId);
      setCalendars(list);
      setSelected((ids) => list.filter((c) => ids.includes(c.id)).map((c) => c.id));
    } catch (e) {
      if (e instanceof AuthExpiredError) props.onAuthExpired();
      else setLoadFailed(true);
    }
  });

  const trimmed = () => name().trim();
  const valid = () => trimmed().length >= 1 && trimmed().length <= NAME_MAX && selected().length >= 1;

  async function save() {
    const c = config();
    if (!c || !valid() || busy() || calendars() === null) return;
    setBusy(true);
    setMessage(null);
    const ids = selected();
    try {
      const result = await relay.patchMe({ name: trimmed(), calendarIds: ids });
      applyConfig(result);
      setMessage({ text: '保存しました', error: false });
      const self = session()?.email ?? '';
      const others = result.members.filter((m) => m.email.toLowerCase() !== me()).map((m) => m.email);
      // 外したカレンダーの共有は自動では外さない
      ensureSharing(calendarApi, ids, others, self).catch((e: unknown) => {
        console.warn('ensureSharing failed', e);
      });
    } catch (e) {
      if (e instanceof AuthExpiredError) return props.onAuthExpired();
      setMessage({ text: SAVE_FAILED, error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="settings__section">
      <h2>自分の設定</h2>
      <label class="field">
        名前
        <input type="text" value={name()} maxLength={NAME_MAX} onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <h3>空きの判定に使うカレンダー</h3>
      <Show
        when={calendars()}
        fallback={
          <Show
            when={loadFailed()}
            fallback={<p>読み込み中…</p>}
          >
            <p class="error" role="alert">カレンダーの一覧を読み込めませんでした。ページを開き直してください</p>
          </Show>
        }
      >
        {(list) => <CalendarPicker calendars={list()} selected={selected()} onChange={setSelected} />}
      </Show>
      <p class="settings__note">選ぶのをやめたカレンダーの共有は、Google カレンダーの設定から外せます</p>
      <Show when={calendars() !== null && selected().length === 0}>
        <p class="error" role="status">カレンダーを1つ以上選んでください</p>
      </Show>
      <Show when={message()}>
        {(m) => (
          <p classList={{ error: m().error }} role={m().error ? 'alert' : 'status'}>
            {m().text}
          </p>
        )}
      </Show>
      <div class="actions">
        <button type="button" class="primary" disabled={busy() || !valid() || calendars() === null} onClick={save}>
          保存
        </button>
      </div>
    </section>
  );
}
