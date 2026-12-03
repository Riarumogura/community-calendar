import { createSignal, Show } from 'solid-js';
import { can, normalizeConfig, type CommunitySettings as Settings } from '@community-calendar/shared';
import { AuthExpiredError } from '../../google/calendar';
import { RelayError } from '../../relay/client';
import { runAclSync } from '../../state/aclSync';
import { config, relay, session, applyConfig } from '../../state/session';

export const PERMISSION_NOTE =
  '『自分が作った予定だけ』の制限はこのアプリの中だけで有効です。共有カレンダーに書き込める人は、Google カレンダーから直接なら他の人の予定も変更・削除できます';

/** 全員に見える。変えられるのはオーナーと管理者だけ（それ以外は読み取り専用） */
export default function CommunitySettings(props: { onAuthExpired: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const email = () => session()?.email ?? '';
  const settings = () => {
    const c = config();
    return c ? normalizeConfig(c).settings : { membersCanCreate: true, membersCanEditOthers: false };
  };
  const editable = () => {
    const c = config();
    return !!c && can(c, email(), 'changeSettings');
  };

  let createEl: HTMLInputElement | undefined;
  let onlyMineEl: HTMLInputElement | undefined;
  let anyoneEl: HTMLInputElement | undefined;
  // 失敗したとき、画面の部品を保存されている値に戻す（設定の値が変わらないと再描画されないため）
  function restore() {
    if (createEl) createEl.checked = settings().membersCanCreate;
    if (onlyMineEl) onlyMineEl.checked = !settings().membersCanEditOthers;
    if (anyoneEl) anyoneEl.checked = settings().membersCanEditOthers;
  }

  async function change(patch: Partial<Settings>) {
    if (busy() || !editable()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await relay.patchSettings(patch);
      applyConfig(result);
      void runAclSync(result, email()); // オーナーなら反映、管理者なら反映待ち、他は何もしない
    } catch (e) {
      restore();
      if (e instanceof AuthExpiredError) return props.onAuthExpired();
      setError(
        e instanceof RelayError && e.status === 403
          ? '設定を変更する権限がありません'
          : '保存できませんでした。もう一度お試しください',
      );
    } finally {
      setBusy(false);
    }
  }

  const locked = () => busy() || !editable();

  return (
    <section class="settings__section">
      <h2>コミュニティの設定</h2>
      <label class="check">
        <input
          ref={createEl}
          type="checkbox"
          checked={settings().membersCanCreate}
          disabled={locked()}
          onChange={(e) => void change({ membersCanCreate: e.currentTarget.checked })}
        />
        <span>メンバーも全体の予定を作れる</span>
      </label>
      <fieldset class="settings__radios" disabled={locked()}>
        <legend>メンバーが変更・削除できる予定</legend>
        <label class="check">
          <input
            ref={onlyMineEl}
            type="radio"
            name="membersCanEditOthers"
            checked={!settings().membersCanEditOthers}
            disabled={locked()}
            onChange={() => void change({ membersCanEditOthers: false })}
          />
          <span>自分が作った予定だけ</span>
        </label>
        <label class="check">
          <input
            ref={anyoneEl}
            type="radio"
            name="membersCanEditOthers"
            checked={settings().membersCanEditOthers}
            disabled={locked()}
            onChange={() => void change({ membersCanEditOthers: true })}
          />
          <span>誰の予定でも</span>
        </label>
      </fieldset>
      <p class="settings__note">{PERMISSION_NOTE}</p>
      <Show when={error()}>{(msg) => <p class="error" role="alert">{msg()}</p>}</Show>
    </section>
  );
}
