import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js';
import { HashRouter, Route } from '@solidjs/router';
import type { CommunityConfig } from '@community-calendar/shared';
import { env } from './env';
import type { Session } from './google/auth';
import { AuthExpiredError } from './google/calendar';
import { ensureSharing } from './google/sharing';
import { loadConfigWithCache } from './relay/configCache';
import {
  auth,
  calendarApi,
  clearSession,
  config,
  configResult,
  decideRoute,
  forceAccountSelect,
  fromCache,
  relay,
  session,
  setConfig,
  setConfigResult,
  setForceAccountSelect,
  setFromCache,
  setSession,
} from './state/session';
import Avatar from './ui/common/Avatar';
import CreateCommunity from './ui/setup/CreateCommunity';
import Join from './ui/setup/Join';
import SignIn from './ui/setup/SignIn';

const EXPIRED_MESSAGE = 'ログインの有効期限が切れました。もう一度ログインしてください';

/** 月表示は Task 10 で作る。それまでの仮の画面 */
function Home(props: { config: CommunityConfig }) {
  return (
    <main class="screen">
      <h1>{props.config.name}</h1>
      <div class="actions">
        <For each={props.config.members}>
          {(m) => <Avatar name={m.name} color={m.color} pictureUrl={m.pictureUrl} />}
        </For>
      </div>
      <p>月表示は準備中です</p>
    </main>
  );
}

function Main() {
  const [phase, setPhase] = createSignal<'idle' | 'loading' | 'error'>('idle');
  const [notice, setNotice] = createSignal<string | undefined>();
  const route = () => decideRoute(session(), configResult());

  function expire() {
    clearSession();
    setPhase('idle');
    setNotice(EXPIRED_MESSAGE);
  }

  async function loadConfig() {
    setPhase('loading');
    try {
      const { result, fromCache: cached } = await loadConfigWithCache(relay, localStorage);
      setConfig(result.status === 'ok' ? result.config : null);
      setFromCache(cached);
      setConfigResult(result);
      setPhase('idle');
    } catch (e) {
      if (e instanceof AuthExpiredError) expire();
      else setPhase('error'); // 中継に届かず控えも無い・429 など
    }
  }

  // ポップアップのため SignIn の押下ハンドラから同期的に呼ばれる
  function signIn(): Promise<Session> {
    return forceAccountSelect() ? auth.signIn({ selectAccount: true }) : auth.signIn();
  }

  function switchAccount() {
    clearSession();
    setForceAccountSelect(true);
  }

  function onSignedIn(s: Session) {
    setForceAccountSelect(false); // 選び直しは1回だけ（ポップアップを閉じた場合は次も選ばせる）
    setNotice(undefined);
    setSession(s);
    void loadConfig();
  }

  /** Join で保存した設定で振り分け直す（完了画面を見せてから） */
  function finishJoin() {
    const c = config();
    if (c) setConfigResult({ status: 'ok', config: c });
  }

  // home に着いたら（ログインごとに1回）自分のカレンダーの共有漏れを裏で直す
  let sharedFor: Session | null = null;
  createEffect(() => {
    const s = session();
    const c = config();
    if (phase() !== 'idle' || route() !== 'home' || !s || !c || sharedFor === s) return;
    sharedFor = s;
    const email = s.email.toLowerCase();
    const mine = c.members.find((m) => m.email.toLowerCase() === email);
    const others = c.members.filter((m) => m.email.toLowerCase() !== email).map((m) => m.email);
    ensureSharing(calendarApi, mine?.calendarIds ?? [], others, s.email).catch((e: unknown) => {
      console.warn('ensureSharing failed', e);
    });
  });

  return (
    <>
      <Show when={fromCache() && phase() === 'idle' && route() !== 'signin'}>
        <p class="banner" role="status">中継サーバーにつながらないため、保存してある設定で表示しています</p>
      </Show>
      <Switch>
        <Match when={phase() === 'loading'}>
          <main class="screen">
            <p>読み込み中…</p>
          </main>
        </Match>
        <Match when={phase() === 'error'}>
          <main class="screen">
            <p class="error" role="alert">中継サーバーにつながりません。時間をおいてもう一度お試しください</p>
            <div class="actions">
              <button type="button" class="primary" onClick={() => void loadConfig()}>
                もう一度試す
              </button>
            </div>
          </main>
        </Match>
        <Match when={route() === 'signin'}>
          <SignIn signIn={signIn} onSignedIn={onSignedIn} notice={notice()} />
        </Match>
        <Match when={route() === 'create'}>
          <CreateCommunity
            session={session()!}
            api={calendarApi}
            relay={relay}
            appUrl={env.appUrl}
            onDone={() => void loadConfig()}
            onAuthExpired={expire}
          />
        </Match>
        <Match when={route() === 'notMember'}>
          <main class="screen">
            <p>このコミュニティのメンバーとして登録されていません</p>
            <p>ログイン中: {session()?.email}</p>
            <div class="actions">
              <button type="button" onClick={switchAccount}>
                別のアカウントでログイン
              </button>
            </div>
          </main>
        </Match>
        <Match when={route() === 'join'}>
          <Join
            session={session()!}
            config={config()!}
            api={calendarApi}
            relay={relay}
            onShared={setConfig}
            onFinish={finishJoin}
            onAuthExpired={expire}
          />
        </Match>
        <Match when={route() === 'home'}>
          <Home config={config()!} />
        </Match>
      </Switch>
    </>
  );
}

export default function App() {
  return (
    <HashRouter>
      <Route path="/" component={Main} />
    </HashRouter>
  );
}
