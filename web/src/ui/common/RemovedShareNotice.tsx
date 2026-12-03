import { createSignal, For } from 'solid-js';
import { normalizeConfig } from '@community-calendar/shared';
import { AuthExpiredError } from '../../google/calendar';
import { revokeShare } from '../../google/sharing';
import { pendingOwner, pendingRemoved, recordAnswer, setPendingRemoved } from '../../state/removedShare';
import { calendarApi, config, safeStorage, session } from '../../state/session';

/** 外された人に自分のカレンダーを共有したままか聞く（1人ずつ） */
function Notice(props: { email: string; onAuthExpired: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const me = () => session()?.email ?? '';
  const done = () => {
    recordAnswer(safeStorage(), me(), props.email);
    setPendingRemoved((l) => l.filter((e) => e !== props.email));
  };

  async function revoke() {
    const c = config();
    if (!c) return;
    // 調べたときと別のアカウントになっていたら、その人のカレンダーからは外さない
    if (me().toLowerCase() !== pendingOwner()) {
      setPendingRemoved((l) => l.filter((e) => e !== props.email));
      return;
    }
    const norm = normalizeConfig(c);
    // 聞いている間に再び追加されていたら外さない
    if (props.email === norm.ownerEmail.toLowerCase() || norm.members.some((m) => m.email.toLowerCase() === props.email)) {
      setPendingRemoved((l) => l.filter((e) => e !== props.email));
      return;
    }
    const mine = norm.members.find((m) => m.email.toLowerCase() === me().toLowerCase())?.calendarIds ?? [];
    setBusy(true);
    setFailed(false);
    try {
      await revokeShare(calendarApi, mine, props.email);
      done();
    } catch (e) {
      if (e instanceof AuthExpiredError) props.onAuthExpired();
      else setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div class="notice" role="group">
      <p>{props.email} さんがコミュニティから外れました。あなたのカレンダーの共有も外しますか？</p>
      {failed() && (
        <p class="error" role="alert">
          共有を外せませんでした。もう一度お試しください
        </p>
      )}
      <div class="actions">
        <button type="button" disabled={busy()} onClick={() => void revoke()}>
          外す
        </button>
        <button type="button" disabled={busy()} onClick={done}>
          残す
        </button>
      </div>
    </div>
  );
}

export default function RemovedShareNotices(props: { onAuthExpired: () => void }) {
  return <For each={pendingRemoved()}>{(email) => <Notice email={email} onAuthExpired={props.onAuthExpired} />}</For>;
}
