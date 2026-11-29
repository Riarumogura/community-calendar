// 使い捨ての検証ページ。本実装では使わない。
import { env } from '../src/env';

const SCOPE =
  'openid email profile https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.acls https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.calendarlist.readonly';
const API = 'https://www.googleapis.com/calendar/v3';
const KEY = 'cc.spike.calendarId';

type TokenResponse = {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
};
type TokenClient = { requestAccessToken: (o?: object) => void };
type Gis = {
  initTokenClient: (c: {
    client_id: string;
    scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type?: string; message?: string }) => void;
  }) => TokenClient;
  hasGrantedAllScopes: (r: TokenResponse, ...s: string[]) => boolean;
};
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: Gis } };
  }
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const gis = () => window.google?.accounts?.oauth2;
let token = '';

const jst = (v: string | number | Date | undefined) =>
  v === undefined
    ? '-'
    : new Date(v).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false }) + ' JST';

function log(title: string, body: unknown, ok: boolean) {
  const d = document.createElement('div');
  d.className = 'entry ' + (ok ? 'ok' : 'ng');
  const text = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  d.textContent = `[${jst(Date.now())}] ${title}\n${text}`;
  $('log').prepend(d);
}

async function call(title: string, method: string, path: string, body?: unknown) {
  if (!token) {
    log(title, '先にログインしてください', false);
    return null;
  }
  try {
    const res = await fetch(API + path, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    const head = `HTTP ${res.status}`;
    if (!res.ok) {
      log(title, `${head}\nerror.message: ${data?.error?.message}\nerror.status: ${data?.error?.status}`, false);
      return null;
    }
    return { head, data };
  } catch (e) {
    log(title, `通信失敗: ${String(e)}`, false);
    return null;
  }
}

const calId = () => $<HTMLInputElement>('calId').value.trim();
const peer = () => $<HTMLInputElement>('peerEmail').value.trim();
function setCalId(id: string) {
  $<HTMLInputElement>('calId').value = id;
  try { localStorage.setItem(KEY, id); } catch { /* 無視 */ }
}
function needCal(title: string) {
  if (!calId()) { log(title, '検証用カレンダー ID がありません', false); return false; }
  return true;
}
function needPeer(title: string) {
  if (!peer()) { log(title, '相手のメールを入力してください', false); return false; }
  return true;
}

// ---- 初期化 ----
try {
  const saved = localStorage.getItem(KEY);
  if (saved) $<HTMLInputElement>('calId').value = saved;
} catch { /* 無視 */ }
$<HTMLInputElement>('calId').addEventListener('change', () => setCalId(calId()));

const standalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
$('mode').textContent = '表示モード: ' + (standalone ? 'ホーム画面のアプリ' : 'ブラウザのタブ');

const loginBtn = $<HTMLButtonElement>('login');
if (env.googleClientId === 'placeholder') {
  $('warn').hidden = false;
} else {
  const t = setInterval(() => {
    if (gis()) { loginBtn.disabled = false; clearInterval(t); }
  }, 200);
}

// ログインはクリックハンドラ内で同期的に呼ぶ（iOS のポップアップブロック対策）
loginBtn.addEventListener('click', () => {
  const g = gis();
  if (!g) return;
  const client = g.initTokenClient({
    client_id: env.googleClientId,
    scope: SCOPE,
    callback: (r) => {
      if (r.error || !r.access_token) {
        log('ログイン', `失敗: ${r.error} ${r.error_description ?? ''}`, false);
        return;
      }
      token = r.access_token;
      const exp = Date.now() + Number(r.expires_in ?? 0) * 1000;
      log(
        'ログイン',
        `成功\n全スコープ付与: ${g.hasGrantedAllScopes(r, ...SCOPE.split(' '))}\nscope: ${r.scope}\n有効期限: ${jst(exp)}`,
        true,
      );
    },
    error_callback: (e) => log('ログイン', `失敗: ${e.type} ${e.message ?? ''}`, false),
  });
  client.requestAccessToken();
});

$('readCal').addEventListener('click', async () => {
  const email = $<HTMLInputElement>('readEmail').value.trim();
  if (!email) return log('他人のカレンダーを読む', 'メールを入力してください', false);
  const now = Date.now();
  const q = new URLSearchParams({
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(now + 30 * 86400000).toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
  });
  const r = await call('他人のカレンダーを読む', 'GET', `/calendars/${encodeURIComponent(email)}/events?${q}`);
  if (!r) return;
  const items: any[] = r.data.items ?? [];
  const pick = (t: any) => (t ? jst(t.dateTime ?? t.date) : '-');
  log(
    '他人のカレンダーを読む',
    `${r.head}\n件数: ${items.length}\n` +
      items
        .slice(0, 3)
        .map((e) => `- ${e.summary ?? '(無題)'}\n  start: ${pick(e.start)}\n  end: ${pick(e.end)}\n  visibility: ${e.visibility ?? '(未設定)'}\n  transparency: ${e.transparency ?? '(未設定)'}`)
        .join('\n'),
    true,
  );
});

$('createCal').addEventListener('click', async () => {
  const title = '検証用カレンダーを作る';
  if (!needPeer(title)) return;
  const r = await call(title, 'POST', '/calendars', { summary: 'cc-spike', timeZone: 'Asia/Tokyo' });
  if (!r) return;
  setCalId(r.data.id);
  log(title, `${r.head}\nid: ${r.data.id}`, true);
  const a = await call('ACL 追加 (writer)', 'POST', `/calendars/${encodeURIComponent(r.data.id)}/acl`, {
    role: 'writer',
    scope: { type: 'user', value: peer() },
  });
  if (a) log('ACL 追加 (writer)', a.head, true);
});

$('createEvent').addEventListener('click', async () => {
  const title = '招待つき予定を作る';
  if (!needCal(title) || !needPeer(title)) return;
  const start = new Date(Date.now() + 86400000);
  const end = new Date(start.getTime() + 3600000);
  const r = await call(title, 'POST', `/calendars/${encodeURIComponent(calId())}/events?sendUpdates=all`, {
    summary: 'cc-spike 招待テスト',
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
    attendees: [{ email: peer() }],
  });
  if (r) log(title, `${r.head}\nid: ${r.data.id}\nstart: ${jst(start)}`, true);
});

$('deleteCal').addEventListener('click', async () => {
  const title = '検証用カレンダーを削除';
  if (!needCal(title)) return;
  const id = calId();
  if (id === 'primary') return log(title, 'cc-spike 以外のカレンダーは削除しません', false);
  const g = await call(title + '（確認）', 'GET', `/calendars/${encodeURIComponent(id)}`);
  if (!g) return;
  if (g.data?.summary !== 'cc-spike') return log(title, 'cc-spike 以外のカレンダーは削除しません', false);
  const r = await call(title, 'DELETE', `/calendars/${encodeURIComponent(id)}`);
  if (r) {
    log(title, r.head, true);
    setCalId('');
    try { localStorage.removeItem(KEY); } catch { /* 無視 */ }
  }
});

$('shareMine').addEventListener('click', async () => {
  const title = '自分のカレンダーを相手に共有';
  if (!needPeer(title)) return;
  const r = await call(title, 'POST', '/calendars/primary/acl?sendNotifications=false', {
    role: 'reader',
    scope: { type: 'user', value: peer() },
  });
  if (r) log(title, r.head, true);
});

$('listOwned').addEventListener('click', async () => {
  const r = await call('所有カレンダー一覧', 'GET', '/users/me/calendarList?minAccessRole=owner');
  if (!r) return;
  const items: any[] = r.data.items ?? [];
  log(
    '所有カレンダー一覧',
    `${r.head}\n` + items.map((c) => `- id: ${c.id}\n  summary: ${c.summary}\n  primary: ${!!c.primary}`).join('\n'),
    true,
  );
});
