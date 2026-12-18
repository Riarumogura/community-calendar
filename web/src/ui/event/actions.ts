import { createSignal } from 'solid-js';
import { TZDate } from '@date-fns/tz';
import type { CommunityConfig, GroupEventSummary, NotifyPayload } from '@community-calendar/shared';
import type { EventDraft } from '../../domain/eventForm';
import type { GroupEvent } from '../../domain/normalize';
import { TZ } from '../../domain/time';
import {
  AuthExpiredError,
  ConflictError,
  ForbiddenError,
  type createCalendarApi,
  type GroupEventInput,
} from '../../google/calendar';
import type { RelayClient } from '../../relay/client';
import { setFlash } from '../../state/flash';
import { auth, setSession } from '../../state/session';

type CalendarApi = ReturnType<typeof createCalendarApi>;

export type ActionDeps = {
  api: Pick<CalendarApi, 'insertGroupEvent' | 'patchGroupEvent' | 'deleteGroupEvent'>;
  relay: Pick<RelayClient, 'notify'>;
  config: CommunityConfig;
};

// 画面から呼ぶ一連の処理。結果は画面に出す文言の材料
export type ActionResult = { ok: true; discordOk: boolean } | { ok: false; error: 'auth' | 'forbidden' | 'conflict' | 'other' };

const pad = (n: number) => String(n).padStart(2, '0');

/** JST のオフセット付き ISO（例 '2026-12-12T19:00:00+09:00'） */
function isoJst(d: Date): string {
  const t = new TZDate(d.getTime(), TZ);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}:${pad(t.getSeconds())}+09:00`;
}

function uniqueLower(emails: string[]): string[] {
  return [...new Set(emails.map((e) => e.toLowerCase()))];
}

function toInput(d: EventDraft, actorEmail: string): GroupEventInput {
  return {
    title: d.title.trim(),
    start: new Date(`${d.startDate}T${d.startTime}:00+09:00`),
    end: new Date(`${d.endDate}T${d.endTime}:00+09:00`),
    attendeeEmails: uniqueLower(d.attendeeEmails),
    updatedBy: actorEmail,
  };
}

function summary(e: { title: string; start: Date; end: Date; attendeeEmails: string[] }): GroupEventSummary {
  return { title: e.title, start: isoJst(e.start), end: isoJst(e.end), attendeeEmails: e.attendeeEmails };
}

const summaryOf = (g: GroupEvent) => summary({ ...g, attendeeEmails: g.attendees.map((a) => a.email) });

function classify(e: unknown): 'auth' | 'forbidden' | 'conflict' | 'other' {
  if (e instanceof AuthExpiredError) return 'auth';
  if (e instanceof ForbiddenError) return 'forbidden';
  if (e instanceof ConflictError) return 'conflict';
  return 'other';
}

/**
 * カレンダーへの書き込みが通り、Discord への投稿を選んだときだけ投稿を頼む（投稿の失敗では取り消さない）。
 * 投稿を頼まなかったときの discordOk は true（失敗の表示を出さない）
 */
async function perform(
  deps: ActionDeps,
  write: () => Promise<unknown>,
  notifyDiscord: boolean,
  payload: () => NotifyPayload,
): Promise<ActionResult> {
  try {
    await write();
  } catch (e) {
    console.warn('group event write failed', e);
    return { ok: false, error: classify(e) };
  }
  if (!notifyDiscord) return { ok: true, discordOk: true };
  let discordOk = false;
  try {
    discordOk = await deps.relay.notify(payload());
  } catch {
    discordOk = false;
  }
  return { ok: true, discordOk };
}

/** 予定ごとの知らせ方。sendEmail: 参加者に Google からメールを送るか / notifyDiscord: Discord のチャンネルに投稿するか */
export type NotifyChoice = { sendEmail: boolean; notifyDiscord: boolean };

export function createGroupEvent(
  deps: ActionDeps,
  draft: EventDraft,
  actorEmail: string,
  choice: NotifyChoice,
): Promise<ActionResult> {
  const input = toInput(draft, actorEmail);
  return perform(
    deps,
    () => deps.api.insertGroupEvent(deps.config.communityCalendarId, input, choice.sendEmail),
    choice.notifyDiscord,
    () => ({ kind: 'created', event: summary(input) }),
  );
}

export function updateGroupEvent(
  deps: ActionDeps,
  before: GroupEvent,
  draft: EventDraft,
  actorEmail: string,
  choice: NotifyChoice,
): Promise<ActionResult> {
  const input = toInput(draft, actorEmail);
  return perform(
    deps,
    () => deps.api.patchGroupEvent(deps.config.communityCalendarId, before.id, before.etag, input, choice.sendEmail),
    choice.notifyDiscord,
    () => ({ kind: 'updated', before: summaryOf(before), after: summary(input) }),
  );
}

export function removeGroupEvent(deps: ActionDeps, ev: GroupEvent, choice: NotifyChoice): Promise<ActionResult> {
  return perform(
    deps,
    () => deps.api.deleteGroupEvent(deps.config.communityCalendarId, ev.id, choice.sendEmail),
    choice.notifyDiscord,
    () => ({ kind: 'deleted', event: summaryOf(ev) }),
  );
}

export const DISCORD_FAILED = 'Discord への投稿に失敗しました';
export const SAVE_FAILED = '保存できませんでした。もう一度お試しください';
export const DELETE_FAILED = '削除できませんでした。もう一度お試しください';
const FORBIDDEN = 'このコミュニティの予定を変更する権限がありません';
const CONFLICT = '他のメンバーが先に変更しました。最新の内容を読み込みます';
const SIGN_IN_FAILED = 'ログインできませんでした。もう一度お試しください';

/**
 * 作成・変更・削除の実行と結果の表示。トークン切れのときは画面（入力）を残したまま再ログインを促し、
 * ログインできたら同じ操作をやり直す
 */
export function createActionRunner(opts: { reload: () => void; done: () => void; onConflict?: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [message, setMessage] = createSignal<string | undefined>();
  const [retry, setRetry] = createSignal<{ run: () => void } | undefined>();

  function askLogin(run: () => void) {
    setRetry({ run });
  }

  async function run(act: () => Promise<ActionResult>, failText = SAVE_FAILED): Promise<void> {
    setBusy(true);
    setMessage(undefined);
    setRetry(undefined);
    const r = await act();
    setBusy(false);
    if (r.ok) {
      opts.reload();
      if (!r.discordOk) setFlash(DISCORD_FAILED);
      opts.done();
      return;
    }
    switch (r.error) {
      case 'auth':
        askLogin(() => void run(act, failText));
        return;
      case 'conflict':
        setMessage(CONFLICT);
        opts.onConflict?.();
        return;
      case 'forbidden':
        setMessage(FORBIDDEN);
        return;
      case 'other':
        setMessage(failText);
        opts.reload(); // 実際の状態を表示する
    }
  }

  /** ［もう一度ログイン］の押下ハンドラから同期的に呼ぶ（ポップアップのため） */
  function relogin() {
    const pending = retry();
    if (!pending) return;
    setBusy(true);
    setMessage(undefined);
    auth.signIn().then(
      (s) => {
        setSession(s);
        setRetry(undefined);
        setBusy(false);
        opts.reload();
        pending.run();
      },
      (e: unknown) => {
        console.warn('re-login failed', e);
        setBusy(false);
        setMessage(SIGN_IN_FAILED);
      },
    );
  }

  return { busy, message, needsLogin: () => retry() !== undefined, askLogin, run, relogin };
}

export type ActionRunner = ReturnType<typeof createActionRunner>;
