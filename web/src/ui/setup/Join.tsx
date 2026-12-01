import { createSignal, For, Match, onMount, Show, Switch } from 'solid-js';
import type { CommunityConfig } from '@community-calendar/shared';
import type { Session } from '../../google/auth';
import { AuthExpiredError, ForbiddenError, type createCalendarApi } from '../../google/calendar';
import { ensureSharing } from '../../google/sharing';
import type { RelayClient } from '../../relay/client';

type CalendarApi = ReturnType<typeof createCalendarApi>;
type OwnedCalendar = Awaited<ReturnType<CalendarApi['listOwnedCalendars']>>[number];

export const INVITE_GUIDE =
  '全体の予定の招待を自分の Google カレンダーに自動で入れるには、どちらかをしてください。①招待メールが届いたら、この送信者からの招待を自動で追加するボタンを押す（招待メールは、予定を作る人が「参加者に Google からメールでも知らせる」を選んだときだけ届きます。一度押せば次からは自動で入ります）②Google カレンダーの「設定」→「予定の設定」→「招待を自分のカレンダーに追加」を「全員から」にする';

export default function Join(props: {
  session: Session;
  config: CommunityConfig;
  api: Pick<CalendarApi, 'listOwnedCalendars' | 'listAcl' | 'insertAcl'>;
  relay: Pick<RelayClient, 'patchMe'>;
  onShared: (c: CommunityConfig) => void;
  onFinish: () => void;
  onAuthExpired?: () => void;
}) {
  const [selected, setSelected] = createSignal<Set<string>>(new Set());
  const [calendars, setCalendars] = createSignal<OwnedCalendar[] | null>(null);
  const [loadFailed, setLoadFailed] = createSignal(false);
  onMount(async () => {
    try {
      // コミュニティ共有カレンダーは作成者が所有するが、個人の予定ではないので選ばせない
      const list = (await props.api.listOwnedCalendars()).filter((c) => c.id !== props.config.communityCalendarId);
      setSelected(new Set(list.filter((c) => c.primary).map((c) => c.id)));
      setCalendars(list);
    } catch (e) {
      if (e instanceof AuthExpiredError && props.onAuthExpired) props.onAuthExpired();
      else setLoadFailed(true);
    }
  });
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [done, setDone] = createSignal(false);

  const me = () => props.session.email.toLowerCase();
  const others = () => props.config.members.filter((m) => m.email.toLowerCase() !== me()).map((m) => m.email);
  // 一覧の並び順で返す
  const selectedIds = () => (calendars() ?? []).filter((c) => selected().has(c.id)).map((c) => c.id);

  function toggle(id: string, on: boolean) {
    const next = new Set(selected());
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  }

  async function share() {
    const ids = selectedIds();
    if (ids.length === 0 || busy()) return;
    setBusy(true);
    setError(null);
    try {
      await ensureSharing(props.api, ids, others(), props.session.email);
      const patch: { calendarIds: string[]; name: string; pictureUrl?: string } = {
        calendarIds: ids,
        name: props.session.name,
      };
      if (props.session.pictureUrl !== undefined) patch.pictureUrl = props.session.pictureUrl;
      const updated = await props.relay.patchMe(patch);
      props.onShared(updated);
      setDone(true);
    } catch (e) {
      if (e instanceof AuthExpiredError && props.onAuthExpired) return props.onAuthExpired();
      setError(
        e instanceof ForbiddenError
          ? 'カレンダーの共有に失敗しました（権限がありません）'
          : '共有に失敗しました。もう一度お試しください',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main class="screen">
      <Show
        when={!done()}
        fallback={
          <>
            <h1>共有しました</h1>
            <p>{INVITE_GUIDE}</p>
            <div class="actions">
              <button type="button" class="primary" onClick={() => props.onFinish()}>
                月表示へ
              </button>
            </div>
          </>
        }
      >
        <h1>{props.config.name}</h1>
        <h2>空きの判定に使うカレンダーを選ぶ</h2>
        <Switch>
          <Match when={loadFailed()}>
            <p class="error" role="alert">カレンダーの一覧を読み込めませんでした。ページを開き直してください</p>
          </Match>
          <Match when={calendars() === null}>
            <p>読み込み中…</p>
          </Match>
          <Match when={calendars()}>
            {(list) => (
              <For each={list()}>
                {(c) => (
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={selected().has(c.id)}
                      onChange={(e) => toggle(c.id, e.currentTarget.checked)}
                    />
                    <span>{c.primary ? `${c.summary}（メイン）` : c.summary}</span>
                  </label>
                )}
              </For>
            )}
          </Match>
        </Switch>
        <p>
          {`選んだカレンダーの予定を、このコミュニティの他のメンバー${props.config.members.length - 1}人に共有します。ツールに出るのはタイトルと時刻だけですが、相手の Google カレンダーからは説明・場所・ゲストなどの詳細も見えます。見せたくない予定は Google カレンダーで『非公開』にしてください（『予定あり』とだけ表示されます）`}
        </p>
        <Show when={error()}>{(msg) => <p class="error" role="alert">{msg()}</p>}</Show>
        <div class="actions">
          <button type="button" class="primary" disabled={busy() || selectedIds().length === 0} onClick={share}>
            共有する
          </button>
        </div>
      </Show>
    </main>
  );
}
