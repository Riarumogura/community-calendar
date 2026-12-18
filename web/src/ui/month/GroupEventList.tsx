import { For, Show } from 'solid-js';
import { TZDate } from '@date-fns/tz';
import type { Member } from '@community-calendar/shared';
import { isEnded } from '../../domain/eventForm';
import type { GroupEvent } from '../../domain/normalize';
import { TZ, jstDateKey } from '../../domain/time';
import Avatar from '../common/Avatar';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const UNKNOWN_COLOR = '#9aa0a6';
const pad = (n: number) => String(n).padStart(2, '0');
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** '12/12(土)' */
function dateLabel(d: Date): string {
  const t = new TZDate(d.getTime(), TZ);
  return `${t.getMonth() + 1}/${t.getDate()}(${DOW[t.getDay()]})`;
}

/** 'HH:mm'。翌日の 0:00 ちょうどに終わる予定は '24:00' と書く */
function hm(d: Date, startedOn?: Date): string {
  const t = new TZDate(d.getTime(), TZ);
  if (startedOn && t.getHours() === 0 && t.getMinutes() === 0 && jstDateKey(d) > jstDateKey(startedOn)) return '24:00';
  return `${pad(t.getHours())}:${pad(t.getMinutes())}`;
}

/** 月表示の下の「○月の全体の予定」一覧 */
export default function GroupEventList(props: {
  month: number;
  events: GroupEvent[];
  members: Member[]; // 表示順（orderMembers 済み）
  viewerEmail: string;
  now: Date;
  canCreate: boolean;
  onCreate: () => void;
  onOpen: (e: GroupEvent) => void;
}) {
  const sorted = () => [...props.events].sort((a, b) => a.start.getTime() - b.start.getTime());
  const memberIndex = (email: string) => {
    const i = props.members.findIndex((m) => same(m.email, email));
    return i < 0 ? props.members.length : i;
  };
  const attendees = (e: GroupEvent) =>
    [...e.attendees].sort((a, b) => memberIndex(a.email) - memberIndex(b.email));
  const joined = (e: GroupEvent) =>
    e.attendees.some((a) => same(a.email, props.viewerEmail) && a.response !== 'declined');

  const createButton = () => (
    <button type="button" class="gev-create" onClick={() => props.onCreate()}>
      ＋ 予定を作る
    </button>
  );

  return (
    <section class="gev">
      <div class="gev-head">
        <h2>
          {props.month}月の全体の予定（{props.events.length}件）
        </h2>
        <Show when={props.events.length > 0 && props.canCreate}>{createButton()}</Show>
      </div>
      <Show
        when={props.events.length > 0}
        fallback={
          <div class="gev-empty">
            <p>この月の全体の予定はまだありません</p>
            <Show when={props.canCreate}>{createButton()}</Show>
          </div>
        }
      >
        <ul class="gev-list">
          <For each={sorted()}>
            {(e) => {
              const ended = () => isEnded(e, props.now);
              return (
                <li>
                  <button
                    type="button"
                    class="gev-row"
                    classList={{ 'gev-row--ended': ended() }}
                    onClick={() => props.onOpen(e)}
                  >
                    <span class="gev-date">{dateLabel(e.start)}</span>
                    <span class="gev-bar" aria-hidden="true" />
                    <span class="gev-body" style={{ 'min-width': '0' }}>
                      <span
                        class="gev-title"
                        title={e.title}
                        style={{ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}
                      >
                        {e.title}
                      </span>
                      <span class="gev-meta">
                        <span class="gev-time">{`${hm(e.start)}–${hm(e.end, e.start)}`}</span>
                        <span class="gev-tag" classList={{ 'gev-tag--me': joined(e) }}>
                          {joined(e) ? '参加' : '不参加'}
                        </span>
                        <Show when={ended()}>
                          <span class="gev-tag">終了</span>
                        </Show>
                      </span>
                    </span>
                    <span class="gev-who">
                      <For each={attendees(e)}>
                        {(a) => {
                          const m = props.members.find((x) => same(x.email, a.email));
                          const name = m?.name ?? a.email;
                          const declined = a.response === 'declined';
                          return (
                            <span
                              class="gev-att"
                              data-response={a.response}
                              aria-label={declined ? `${name}（いいえ）` : name}
                            >
                              <span class="gev-att__icon" style={declined ? { opacity: '0.3' } : undefined}>
                                <Avatar name={name} color={m?.color ?? UNKNOWN_COLOR} pictureUrl={m?.pictureUrl} size={20} />
                              </span>
                              <Show when={declined}>
                                <span class="gev-att__x" aria-hidden="true">
                                  ×
                                </span>
                              </Show>
                            </span>
                          );
                        }}
                      </For>
                    </span>
                  </button>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </section>
  );
}
