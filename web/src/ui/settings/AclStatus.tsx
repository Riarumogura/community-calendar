import { Match, Show, Switch } from 'solid-js';
import { can } from '@community-calendar/shared';
import { aclSyncState, runAclSync } from '../../state/aclSync';
import { config, session } from '../../state/session';

/** Google の共有設定への反映状況。オーナー・管理者にだけ出す */
export default function AclStatus() {
  const me = () => session()?.email ?? '';
  const visible = () => {
    const c = config();
    return !!c && can(c, me(), 'manageMembers');
  };
  return (
    <Show when={visible()}>
      <Switch>
        <Match when={aclSyncState().status === 'running'}>
          <p class="settings__note" role="status">Google の共有設定に反映しています…</p>
        </Match>
        <Match when={aclSyncState().status === 'failed'}>
          <p class="error" role="alert">
            Google の共有設定への反映に失敗しました{' '}
            <button
              type="button"
              onClick={() => {
                const c = config();
                if (c) void runAclSync(c, me());
              }}
            >
              もう一度反映する
            </button>
          </p>
        </Match>
        <Match when={aclSyncState().status === 'pending'}>
          <p class="settings__note" role="status">Google への反映待ち（オーナーが次に開いたときに反映）</p>
        </Match>
      </Switch>
    </Show>
  );
}
