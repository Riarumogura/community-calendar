import { Show } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { config } from '../../state/session';
import CommunitySettings from './CommunitySettings';
import AclStatus from './AclStatus';
import MembersSection from './MembersSection';
import MySettings from './MySettings';
import './settings.css';

/** 設定画面。上から 自分の設定 / コミュニティの設定 */
export default function SettingsPage(props: { onAuthExpired: () => void }) {
  const navigate = useNavigate();
  return (
    <main class="settings">
      <header class="settings__head">
        <button type="button" class="settings__back" onClick={() => navigate('/')}>
          戻る
        </button>
        <h1>設定</h1>
      </header>
      <Show when={config()}>
        <AclStatus />
        <MySettings onAuthExpired={props.onAuthExpired} />
        <CommunitySettings onAuthExpired={props.onAuthExpired} />
        <MembersSection onAuthExpired={props.onAuthExpired} />
      </Show>
    </main>
  );
}
