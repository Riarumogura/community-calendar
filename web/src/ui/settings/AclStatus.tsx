import { Match, Show, Switch } from 'solid-js';
import { can } from '@community-calendar/shared';
import { aclSyncState, runAclSync } from '../../state/aclSync';
import { config, fromCache, session } from '../../state/session';

/** Google の共有設定への反映状況。オーナー・管理者にだけ出す */
export default function AclStatus() {
  const me = () => session()?.email ?? '';
  const visible = () => {
    const c = config();
    return !!c && can(c, me(), 'manageMembers');
  };
  const who = () => {
    const c = config();
    const names = aclSyncState().failed.map((e) => {
      const m = c?.members.find((x) => x.email.toLowerCase() === e.toLowerCase());
      return m ? `${m.name} (${e})` : e;
    });
    return names.length ? `（対象: ${names.join(', ')}）` : '';
  };
  return (
    <Show when={visible()}>
      <Switch>
        <Match when={aclSyncState().status === 'running'}>
          <p class="settings__note" role="status">Google の共有設定に反映しています…</p>
        </Match>
        <Match when={aclSyncState().status === 'failed'}>
          <p class="error" role="alert">
            Google の共有設定への反映に失敗しました{who()}{' '}
            <button
              type="button"
              disabled={fromCache()}
              onClick={() => {
                const c = config();
                if (c && !fromCache()) void runAclSync(c, me());
              }}
            >
              もう一度反映する
            </button>
          </p>
        </Match>
        <Match when={aclSyncState().status === 'pending'}>
          <>
            <p class="settings__note" role="status">Google への反映待ち（オーナーが次に開いたときに反映）</p>
            <p class="settings__note">それまでは、Google カレンダーから直接なら予定を変更・削除できる場合があります</p>
          </>
        </Match>
      </Switch>
    </Show>
  );
}
