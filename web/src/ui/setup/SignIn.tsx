import { createSignal, Show } from 'solid-js';
import type { Session } from '../../google/auth';

const SCOPES_MESSAGE =
  'カレンダーへのアクセスがすべて許可されていません。もう一度［Googleで続ける］を押し、「すべて選択」にチェックしてください';
const FAILED_MESSAGE = 'ログインできませんでした。もう一度お試しください';

export default function SignIn(props: {
  signIn: () => Promise<Session>;
  onSignedIn: (s: Session) => void;
  notice?: string;
}) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // ポップアップがブロックされないよう、押下のハンドラから直接 signIn を呼ぶ
  function onClick() {
    setBusy(true);
    setError(null);
    props
      .signIn()
      .then((s) => props.onSignedIn(s))
      .catch((e: unknown) => {
        setError(e instanceof Error && e.message === 'scopes_not_granted' ? SCOPES_MESSAGE : FAILED_MESSAGE);
      })
      .finally(() => setBusy(false));
  }

  return (
    <main class="screen">
      <h1>コミュニティカレンダー</h1>
      <Show when={error() ?? props.notice}>{(msg) => <p class="error" role="alert">{msg()}</p>}</Show>
      <button type="button" class="primary" disabled={busy()} onClick={onClick}>
        Googleで続ける
      </button>
    </main>
  );
}
