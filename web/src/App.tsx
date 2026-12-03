import { createContext, createEffect, createSignal, Match, on, Show, Switch, useContext } from 'solid-js';
import { HashRouter, Navigate, Route, type RouteSectionProps } from '@solidjs/router';
import { env } from './env';
import type { Session } from './google/auth';
import { AuthExpiredError } from './google/calendar';
import { canSyncAcl } from '@community-calendar/shared';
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
  safeStorage,
  session,
  setConfig,
  applyConfig,
  setConfigResult,
  setForceAccountSelect,
  setFromCache,
  setSession,
} from './state/session';
import { resetAclSync, runAclSync } from './state/aclSync';
import { loadRemovedShare, resetRemovedShare } from './state/removedShare';
import { resetMonth } from './state/monthData';
import DayPage from './ui/day/DayPage';
import EditEventPage from './ui/event/EditEventPage';
import NewEventPage from './ui/event/NewEventPage';
import MonthPage from './ui/month/MonthPage';
import CreateCommunity from './ui/setup/CreateCommunity';
import Join from './ui/setup/Join';
import SettingsPage from './ui/settings/SettingsPage';
import SignIn from './ui/setup/SignIn';

const EXPIRED_MESSAGE = 'ログインの有効期限が切れました。もう一度ログインしてください';

/** 画面からトークン切れを知らせて、ログイン画面に戻す */
const ExpireContext = createContext<() => void>(() => {});

function Home() {
  return <MonthPage onAuthExpired={useContext(ExpireContext)} />;
}

function Settings() {
  return <SettingsPage onAuthExpired={useContext(ExpireContext)} />;
}

function Day() {
  return <DayPage onAuthExpired={useContext(ExpireContext)} />;
}

/** ログイン・作成・参加・メンバー外・エラーの振り分け。home のときだけ各ルートの画面を出す */
function Gate(props: RouteSectionProps) {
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
      const { result, fromCache: cached } = await loadConfigWithCache(relay, safeStorage());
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

  // ログアウト・アカウント切り替えで前の人の月の予定を残さない
  createEffect(
    on(session, (s) => {
      if (!s) {
        resetMonth();
        resetAclSync();
        resetRemovedShare();
      }
    }),
  );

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

  // 中継から取れた新しい設定のときだけ ACL を同期（控えの古い設定で権限を書かない）
  let aclFor: Session | null = null;
  createEffect(() => {
    const s = session();
    const c = config();
    if (phase() !== 'idle' || route() !== 'home' || !s || !c || fromCache() || aclFor === s) return;
    aclFor = s;
    if (canSyncAcl(c, s.email)) void runAclSync(c, s.email);
  });

  // 新しい設定のときだけ（ログインごとに1回）、外された人への共有を続けるか聞く対象を調べる
  let removedFor: Session | null = null;
  createEffect(() => {
    const s = session();
    const c = config();
    if (phase() !== 'idle' || route() !== 'home' || !s || !c || fromCache() || removedFor === s) return;
    removedFor = s;
    void loadRemovedShare(calendarApi, c, s.email, safeStorage());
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
            onShared={applyConfig}
            onFinish={finishJoin}
            onAuthExpired={expire}
          />
        </Match>
        <Match when={route() === 'home'}>
          <ExpireContext.Provider value={expire}>{props.children}</ExpireContext.Provider>
        </Match>
      </Switch>
    </>
  );
}

export default function App() {
  return (
    <HashRouter root={Gate}>
      <Route path="/" component={Home} />
      <Route path="/day/:date" component={Day} />
      <Route path="/settings" component={Settings} />
      <Route path="/event/new" component={NewEventPage} />
      <Route path="/event/:id" component={EditEventPage} />
      <Route path="*404" component={() => <Navigate href="/" />} />
    </HashRouter>
  );
}
