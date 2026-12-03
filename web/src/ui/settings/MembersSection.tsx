import { createSignal, For, Show } from 'solid-js';
import {
  can,
  canRemove,
  canSetRole,
  normalizeConfig,
  roleOf,
  type Role,
} from '@community-calendar/shared';
import { AuthExpiredError } from '../../google/calendar';
import { removeFromUpcomingEvents } from '../../google/sharing';
import { env } from '../../env';
import { RelayError } from '../../relay/client';
import { runAclSync } from '../../state/aclSync';
import { calendarApi, config, relay, session, applyConfig } from '../../state/session';
import ConfirmDialog from '../event/ConfirmDialog';

export const REMOVE_NOTE = 'この人がメンバーに共有しているカレンダーは、本人が Google カレンダーで共有をやめるまで残ります';
const LOSE_WRITE = 'さんは全体の予定を作成・変更・削除できなくなります';
const ROLE_LABEL: Record<'owner' | Role, string> = { owner: 'オーナー', admin: '管理者', member: 'メンバー', viewer: '閲覧のみ' };
const ASSIGNABLE: Role[] = ['admin', 'member', 'viewer'];

function errorMessage(e: unknown, fallback: string): string {
  if (e instanceof RelayError) {
    if (e.code === 'exists' || (e.status === 409 && e.code !== 'limit_reached')) return 'すでにメンバーです';
    if (e.code === 'limit_reached') return '人数の上限に達しています';
    if (e.status === 403) return '権限がありません';
  }
  return fallback;
}

type Pending =
  | { kind: 'viewer'; email: string; name: string; role: Role; el: HTMLSelectElement }
  | { kind: 'remove'; email: string; name: string };

/** メンバーの一覧。追加・役割の変更・外すのはオーナーと管理者だけ */
export default function MembersSection(props: { onAuthExpired: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [email, setEmail] = createSignal('');
  const [newRole, setNewRole] = createSignal<Role>('member');
  const [pending, setPending] = createSignal<Pending | null>(null);
  const [added, setAdded] = createSignal(false);
  const [copied, setCopied] = createSignal(false);
  // 外しきれていない人ごとの通知。failed が null のときは件数が分からない
  type Leftover = { email: string; name: string; failed: number | null };
  const [leftovers, setLeftovers] = createSignal<Leftover[]>([]);
  let urlEl: HTMLElement | undefined;

  const me = () => session()?.email ?? '';
  const cfg = () => {
    const c = config();
    return c ? normalizeConfig(c) : null;
  };
  const manage = () => {
    const c = config();
    return !!c && can(c, me(), 'manageMembers');
  };
  const atLimit = () => {
    const c = cfg();
    return !!c && c.members.length >= c.limits.maxMembers;
  };
  const roleOptions = (target: string, current: Role): Role[] => {
    const c = config()!;
    return ASSIGNABLE.filter((r) => r === current || canSetRole(c, me(), target, r));
  };
  const addOptions = (): Role[] => (can(config()!, me(), 'manageAdmins') ? ASSIGNABLE : ['member', 'viewer']);

  /** 失敗時のエラー処理。認証切れは呼び出し元へ */
  function fail(e: unknown, fallback: string) {
    if (e instanceof AuthExpiredError) return props.onAuthExpired();
    setError(errorMessage(e, fallback));
  }

  async function add() {
    const value = email().trim();
    if (busy() || !manage() || !value || atLimit()) return;
    setBusy(true);
    setError(null);
    setAdded(false);
    try {
      const result = await relay.addMember(value, newRole());
      applyConfig(result);
      void runAclSync(result, me());
      setEmail('');
      setCopied(false);
      setAdded(true);
    } catch (e) {
      fail(e, '追加できませんでした。もう一度お試しください');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(env.appUrl);
      setCopied(true);
    } catch {
      const sel = window.getSelection();
      if (urlEl && sel) {
        const range = document.createRange();
        range.selectNodeContents(urlEl);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  async function applyRole(target: string, role: Role, el: HTMLSelectElement, saved: Role) {
    if (busy() || !manage()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await relay.setRole(target, role);
      applyConfig(result);
      void runAclSync(result, me());
    } catch (e) {
      el.value = saved; // 保存されている値に戻す
      fail(e, '変更できませんでした。もう一度お試しください');
    } finally {
      setBusy(false);
    }
  }

  function onRoleChange(m: { email: string; name: string }, saved: Role, el: HTMLSelectElement) {
    const next = el.value as Role;
    if (next === saved) return;
    if (next === 'viewer') {
      setPending({ kind: 'viewer', email: m.email, name: m.name, role: saved, el });
      return;
    }
    void applyRole(m.email, next, el, saved);
  }

  function setLeftover(entry: Leftover, done: boolean) {
    setLeftovers((l) => {
      const rest = l.filter((x) => x.email !== entry.email);
      return done ? rest : l.some((x) => x.email === entry.email) ? l.map((x) => (x.email === entry.email ? entry : x)) : [...l, entry];
    });
  }

  async function purge(target: string, name: string) {
    try {
      const c = config()!;
      const { failed } = await removeFromUpcomingEvents(calendarApi, c.communityCalendarId, target, me(), new Date());
      setLeftover({ email: target, name, failed }, failed === 0);
    } catch (e) {
      setLeftover({ email: target, name, failed: null }, false); // 件数は分からない
      if (e instanceof AuthExpiredError) props.onAuthExpired();
    }
  }

  async function remove(target: string, name: string) {
    if (busy() || !manage()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await relay.removeMember(target);
      applyConfig(result);
      void runAclSync(result, me());
      await purge(target, name);
    } catch (e) {
      fail(e, '外せませんでした。もう一度お試しください');
    } finally {
      setBusy(false);
    }
  }

  async function retry(l: Leftover) {
    if (busy()) return;
    setBusy(true);
    try {
      await purge(l.email, l.name);
    } finally {
      setBusy(false);
    }
  }

  function confirm() {
    const p = pending();
    setPending(null);
    if (!p) return;
    if (p.kind === 'viewer') void applyRole(p.email, 'viewer', p.el, p.role);
    else void remove(p.email, p.name);
  }
  function cancel() {
    const p = pending();
    setPending(null);
    if (p?.kind === 'viewer') p.el.value = p.role;
  }

  return (
    <section class="settings__section">
      <h2>メンバー</h2>
      <Show when={cfg()}>
        {(c) => (
          <ul class="members">
            <For each={c().members}>
              {(m) => {
                const role = () => roleOf(c(), m.email) as 'owner' | Role;
                const options = () => (role() === 'owner' || !manage() ? [] : roleOptions(m.email, role() as Role));
                return (
                  <li class="members__row">
                    <span class="members__name">{m.name}</span>
                    <span class="members__email">{m.email}</span>
                    <Show when={options().length > 1} fallback={<span class="members__role">{ROLE_LABEL[role()]}</span>}>
                      <select
                        aria-label={`${m.name}の役割`}
                        disabled={busy()}
                        value={role()}
                        onChange={(e) => onRoleChange(m, role() as Role, e.currentTarget)}
                      >
                        <For each={options()}>{(r) => <option value={r} selected={r === role()}>{ROLE_LABEL[r]}</option>}</For>
                      </select>
                    </Show>
                    <Show when={manage() && canRemove(c(), me(), m.email)}>
                      <button
                        type="button"
                        class="danger"
                        disabled={busy()}
                        onClick={() => setPending({ kind: 'remove', email: m.email, name: m.name })}
                      >
                        外す
                      </button>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        )}
      </Show>
      <Show when={manage()}>
        <div class="members__add">
          <label>
            メールアドレス
            <input type="email" value={email()} disabled={busy()} onInput={(e) => setEmail(e.currentTarget.value)} />
          </label>
          <label>
            役割
            <select value={newRole()} disabled={busy()} onChange={(e) => setNewRole(e.currentTarget.value as Role)}>
              <For each={addOptions()}>{(r) => <option value={r}>{ROLE_LABEL[r]}</option>}</For>
            </select>
          </label>
          <button type="button" disabled={busy() || atLimit() || !email().trim()} onClick={() => void add()}>
            メンバーを追加
          </button>
        </div>
        <Show when={atLimit()}>
          <p class="settings__note">人数の上限（{cfg()!.limits.maxMembers}人）に達しています</p>
        </Show>
        <Show when={added()}>
          <div class="members__added">
            <p>新しいメンバーは、オーナーが Google Cloud のテストユーザーに登録するまでログインできません</p>
            <p>参加用 URL を Discord などで送ってください</p>
            <code class="url" ref={urlEl}>{env.appUrl}</code>
            <button type="button" onClick={() => void copy()}>コピー</button>
            <Show when={copied()}><span role="status">コピーしました</span></Show>
          </div>
        </Show>
      </Show>
      <Show when={error()}>{(msg) => <p class="error" role="alert">{msg()}</p>}</Show>
      <For each={leftovers()}>
        {(l) => (
          <p class="error" role="alert">
            {l.name || l.email}さん: {l.failed === null ? '外せなかった予定があります' : `${l.failed}件の予定から外せませんでした`}{' '}
            <button type="button" disabled={busy()} onClick={() => void retry(l)}>もう一度試す</button>
          </p>
        )}
      </For>
      <Show when={pending()}>
        {(p) => (
          <Show
            when={p().kind === 'remove'}
            fallback={
              <ConfirmDialog title={`${p().name}さんを閲覧のみにしますか？`} confirmLabel="閲覧のみにする" onConfirm={confirm} onCancel={cancel}>
                <p>{p().name}{LOSE_WRITE}</p>
              </ConfirmDialog>
            }
          >
            <ConfirmDialog title={`${p().name}さんをコミュニティから外しますか？`} confirmLabel="外す" danger onConfirm={confirm} onCancel={cancel}>
              <p>{p().name}{LOSE_WRITE}</p>
              <p>{REMOVE_NOTE}</p>
            </ConfirmDialog>
          </Show>
        )}
      </Show>
    </section>
  );
}
