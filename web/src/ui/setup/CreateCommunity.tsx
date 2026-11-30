import { createSignal, Index, Show } from 'solid-js';
import { GROUP_COLOR, type CommunityConfig } from '@community-calendar/shared';
import { assignColors } from '../../domain/members';
import type { Session } from '../../google/auth';
import { AuthExpiredError, type createCalendarApi } from '../../google/calendar';
import { shareCommunityCalendar } from '../../google/sharing';
import type { RelayClient } from '../../relay/client';

type CalendarApi = ReturnType<typeof createCalendarApi>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME = 40;
const OTHER_ROWS = 3; // 自分を含めて4人

/** 入力を検査し、問題があれば文言を返す */
function validate(name: string, me: string, others: string[]): string | null {
  if (!name) return 'コミュニティ名を入力してください';
  if (name.length > MAX_NAME) return `コミュニティ名は${MAX_NAME}文字以内にしてください`;
  if (others.length === 0) return '自分以外のメンバーを1人以上入力してください';
  const bad = others.find((e) => !EMAIL_RE.test(e));
  if (bad) return `メールアドレスの形が正しくありません: ${bad}`;
  const seen = new Set([me]);
  for (const e of others) {
    if (seen.has(e)) return `同じメールアドレスが重複しています: ${e}`;
    seen.add(e);
  }
  return null;
}

export default function CreateCommunity(props: {
  session: Session;
  api: Pick<CalendarApi, 'createCalendar' | 'listAcl' | 'insertAcl'>;
  relay: Pick<RelayClient, 'putConfig'>;
  appUrl: string;
  onDone: () => void;
  onAuthExpired?: () => void;
}) {
  const me = () => props.session.email.toLowerCase();
  const [name, setName] = createSignal('');
  const [rows, setRows] = createSignal<string[]>(Array(OTHER_ROWS).fill(''));
  const [calendarId, setCalendarId] = createSignal<string | null>(null); // やり直しで2つ目を作らない
  const [progress, setProgress] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [done, setDone] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  let urlEl: HTMLElement | undefined;

  function setRow(i: number, v: string) {
    setRows(rows().map((r, j) => (j === i ? v : r)));
  }

  async function create() {
    if (progress()) return;
    const n = name().trim();
    const others = rows().map((r) => r.trim().toLowerCase()).filter(Boolean);
    const invalid = validate(n, me(), others);
    setError(invalid);
    if (invalid) return;
    try {
      let id = calendarId();
      if (!id) {
        setProgress('共有カレンダーを作っています…');
        id = (await props.api.createCalendar(n)).id;
        setCalendarId(id);
      }
      setProgress('メンバーに共有しています…');
      await shareCommunityCalendar(props.api, id, others, me());
      setProgress('設定を保存しています…');
      const emails = [me(), ...others];
      const config: CommunityConfig = {
        name: n,
        ownerEmail: me(),
        communityCalendarId: id,
        groupColor: GROUP_COLOR,
        members: assignColors(emails).map(({ email, color }) => ({
          email,
          name: email.split('@')[0],
          color,
          calendarIds: [],
        })),
        createdAt: new Date().toISOString(),
      };
      await props.relay.putConfig(config);
      setDone(true);
    } catch (e) {
      if (e instanceof AuthExpiredError && props.onAuthExpired) return props.onAuthExpired();
      setError(`作成に失敗しました。もう一度お試しください（${e instanceof Error ? e.message : String(e)}）`);
    } finally {
      setProgress(null);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(props.appUrl);
      setCopied(true);
    } catch {
      // コピーできない環境では文字を選択状態にして手でコピーしてもらう
      const sel = window.getSelection();
      if (urlEl && sel) {
        const range = document.createRange();
        range.selectNodeContents(urlEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  return (
    <main class="screen">
      <Show
        when={!done()}
        fallback={
          <>
            <h1>コミュニティを作りました</h1>
            <p>参加用 URL を Discord で配ってください</p>
            <code class="url" ref={urlEl}>{props.appUrl}</code>
            <div class="actions">
              <button type="button" onClick={copy}>コピー</button>
              <Show when={copied()}><span role="status">コピーしました</span></Show>
            </div>
            <p>
              Discord への投稿を使うには、オーナーが中継サーバー（VM）の設定ファイルに Discord の Webhook URL を書いてください（この画面からは入れません）
            </p>
            <div class="actions">
              <button type="button" class="primary" onClick={() => props.onDone()}>
                続けて自分のカレンダーを選ぶ
              </button>
            </div>
          </>
        }
      >
        <h1>コミュニティを作る</h1>
        <label class="field">
          コミュニティ名
          <input
            type="text"
            maxLength={MAX_NAME}
            value={name()}
            onInput={(e) => setName(e.currentTarget.value)}
            disabled={calendarId() !== null}
          />
        </label>
        <p>メンバーの Gmail アドレス（自分を含め4人）</p>
        <label class="field">
          メンバー1（自分）
          <input type="email" value={me()} readOnly />
        </label>
        <Index each={rows()}>
          {(row, i) => (
            <label class="field">
              {`メンバー${i + 2}`}
              <input
                type="email"
                autocomplete="off"
                value={row()}
                onInput={(e) => setRow(i, e.currentTarget.value)}
              />
            </label>
          )}
        </Index>
        <Show when={error()}>{(msg) => <p class="error" role="alert">{msg()}</p>}</Show>
        <Show when={progress()}>{(msg) => <p role="status">{msg()}</p>}</Show>
        <div class="actions">
          <button type="button" class="primary" disabled={progress() !== null} onClick={create}>
            作成する
          </button>
        </div>
      </Show>
    </main>
  );
}
