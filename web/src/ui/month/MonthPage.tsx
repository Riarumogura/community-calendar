import { createEffect, For, onCleanup, Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { can, canSyncAcl, GROUP_COLOR } from '@community-calendar/shared';
import { orderMembers } from '../../domain/members';
import { jstDateKey } from '../../domain/time';
import { AuthExpiredError } from '../../google/calendar';
import { aclSyncState } from '../../state/aclSync';
import { flash, setFlash } from '../../state/flash';
import { highlightedDate, setHighlightedDate, useMonth } from '../../state/monthData';
import { config, session } from '../../state/session';
import RemovedShareNotices from '../common/RemovedShareNotice';
import Legend from '../common/Legend';
import ReloadButton from '../common/ReloadButton';
import DayCell from './DayCell';
import GroupEventList from './GroupEventList';
import './month.css';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const pad = (n: number) => String(n).padStart(2, '0');

/** 月表示（メンバー別）と、その月の全体の予定一覧 */
export default function MonthPage(props: { onAuthExpired: () => void }) {
  const m = useMonth();
  const navigate = useNavigate();
  const viewer = () => session()?.email ?? '';
  const canCreate = () => {
    const c = config();
    return !!c && can(c, viewer(), 'createEvent');
  };
  const aclFailed = () => {
    const c = config();
    return !!c && canSyncAcl(c, viewer()) && aclSyncState().status === 'failed';
  };
  const members = () => orderMembers(config()?.members ?? [], viewer());
  const groupColor = () => config()?.groupColor || GROUP_COLOR;
  const authExpired = () => m.error() instanceof AuthExpiredError;
  const failed = () => m.error() !== undefined && !authExpired();

  createEffect(() => {
    if (authExpired()) props.onAuthExpired();
  });
  onCleanup(() => setFlash(null)); // 予定の操作のあとの知らせは月表示を離れたら消す

  return (
    <main class="month">
      <header class="month__head">
        <button type="button" class="month__nav" aria-label="前の月" onClick={() => m.prev()}>
          ‹
        </button>
        <h1>
          {m.year()}年{m.month()}月
        </h1>
        <button type="button" class="month__nav" aria-label="次の月" onClick={() => m.next()}>
          ›
        </button>
        <div class="month__tools">
          <Show when={m.loading() && m.data()}>
            <span class="month__status" role="status">
              読み込み中…
            </span>
          </Show>
          <ReloadButton onClick={() => void m.reload()} busy={m.loading()} />
          <button type="button" class="month__nav" aria-label={aclFailed() ? '設定（Google への反映に失敗）' : '設定'} title={aclFailed() ? '設定（Google への反映に失敗）' : '設定'} onClick={() => navigate('/settings')}>
            ⚙<Show when={aclFailed()}><span class="month__badge" aria-hidden="true">!</span></Show>
          </button>
        </div>
      </header>
      <RemovedShareNotices onAuthExpired={props.onAuthExpired} />
      <Show when={flash()}>
        {(f) => (
          <p class="error" role="status">
            {f()}
          </p>
        )}
      </Show>
      <Legend members={members()} groupColor={groupColor()} />
      <Show when={failed()}>
        <p class="error" role="alert">
          予定を読み込めませんでした{' '}
          <button type="button" onClick={() => void m.reload()}>
            もう一度試す
          </button>
        </p>
      </Show>
      <Show
        when={m.data()}
        fallback={
          <Show when={!failed()}>
            <p class="month__status" role="status">
              読み込み中…
            </p>
          </Show>
        }
      >
        {(d) => {
          const prefix = () => `${d().year}-${pad(d().month)}-`;
          const today = () => jstDateKey(new Date());
          return (
            <>
              <Show when={d().groupsError}>
                <p class="error" role="alert">
                  全体の予定を読み込めませんでした
                </p>
              </Show>
              <div class="month-grid" classList={{ 'month-grid--stale': d().year !== m.year() || d().month !== m.month() }}>
                <For each={DOW}>
                  {(w, i) => (
                    <div class="month-grid__dow" classList={{ sun: i() === 0, sat: i() === 6 }}>
                      {w}
                    </div>
                  )}
                </For>
                <For each={d().days}>
                  {(day) => {
                    const key = jstDateKey(day);
                    return (
                      <DayCell
                        day={day}
                        inMonth={key.startsWith(prefix())}
                        today={key === today()}
                        highlighted={highlightedDate() === key}
                        members={members()}
                        byMember={d().byMember}
                        groupColor={groupColor()}
                        onOpen={() => navigate(`/day/${key}`)}
                      />
                    );
                  }}
                </For>
              </div>
              <GroupEventList
                month={d().month}
                events={d().groups}
                members={members()}
                viewerEmail={viewer()}
                now={new Date()}
                canCreate={canCreate()}
                onCreate={() => navigate('/event/new')}
                onOpen={(e) => {
                  setHighlightedDate(jstDateKey(e.start));
                  navigate(`/event/${encodeURIComponent(e.id)}`);
                }}
              />
            </>
          );
        }}
      </Show>
    </main>
  );
}
