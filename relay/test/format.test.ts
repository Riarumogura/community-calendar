import { expect, test } from 'vitest';
import { formatNotify } from '../src/format.js';

const URL = 'https://riarumogura.github.io/community-calendar/';
const names: Record<string, string> = { a: 'A', b: 'B', c: 'C', h: 'はやと' };
const nameOf = (e: string) => names[e] ?? e;

test('formatNotify 作成', () => {
  expect(
    formatNotify(
      { kind: 'created', event: { title: 'ボドゲ会', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T23:00:00+09:00', attendeeEmails: ['a', 'b'] } },
      'はやと', nameOf, URL,
    ),
  ).toBe('📅 はやとさんが全体の予定を作成しました｜ボドゲ会｜12/12(土) 19:00–23:00｜参加: A・B｜' + URL);
});

test('formatNotify 変更: 時刻と参加の増減だけ', () => {
  expect(
    formatNotify(
      {
        kind: 'updated',
        before: { title: '忘年会の買い出し', start: '2026-12-26T13:00:00+09:00', end: '2026-12-26T17:00:00+09:00', attendeeEmails: ['a', 'c'] },
        after: { title: '忘年会の買い出し', start: '2026-12-26T14:00:00+09:00', end: '2026-12-26T18:00:00+09:00', attendeeEmails: ['a', 'h'] },
      },
      'はやと', nameOf, URL,
    ),
  ).toBe('✏️ はやとさんが全体の予定を変更しました｜忘年会の買い出し｜12/26(土)｜時刻: 13:00–17:00 → 14:00–18:00｜参加: ＋はやと −C｜' + URL);
});

test('formatNotify 変更: タイトルと日付の変更、参加は ＋ だけ', () => {
  expect(
    formatNotify(
      {
        kind: 'updated',
        before: { title: '鍋', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T21:00:00+09:00', attendeeEmails: ['a'] },
        after: { title: '鍋パ', start: '2026-12-13T19:00:00+09:00', end: '2026-12-13T21:00:00+09:00', attendeeEmails: ['a', 'b', 'c'] },
      },
      'はやと', nameOf, URL,
    ),
  ).toBe('✏️ はやとさんが全体の予定を変更しました｜鍋パ｜12/13(日)｜タイトル: 鍋 → 鍋パ｜時刻: 12/12(土) 19:00–21:00 → 12/13(日) 19:00–21:00｜参加: ＋B・C｜' + URL);
});

test('formatNotify 変更: 参加が − だけ', () => {
  const ev = { title: 'x', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T21:00:00+09:00' };
  expect(
    formatNotify(
      { kind: 'updated', before: { ...ev, attendeeEmails: ['a', 'b'] }, after: { ...ev, attendeeEmails: ['a'] } },
      'はやと', nameOf, URL,
    ),
  ).toBe('✏️ はやとさんが全体の予定を変更しました｜x｜12/12(土)｜参加: −B｜' + URL);
});

test('formatNotify 削除', () => {
  expect(
    formatNotify(
      { kind: 'deleted', event: { title: 'ボドゲ会', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T23:00:00+09:00', attendeeEmails: ['a'] } },
      'はやと', nameOf, URL,
    ),
  ).toBe('🗑️ はやとさんが全体の予定を削除しました｜ボドゲ会｜12/12(土) 19:00–23:00');
});

test('UTC 表記の時刻も JST で整形する', () => {
  expect(
    formatNotify(
      { kind: 'deleted', event: { title: 't', start: '2026-12-12T10:00:00Z', end: '2026-12-12T14:00:00Z', attendeeEmails: [] } },
      'はやと', nameOf, URL,
    ),
  ).toBe('🗑️ はやとさんが全体の予定を削除しました｜t｜12/12(土) 19:00–23:00');
});

test('クライアント由来の文字列は Discord Markdown をエスケープする', () => {
  const out = formatNotify(
    { kind: 'created', event: { title: '[click](https://evil.example) **bold**', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T23:00:00+09:00', attendeeEmails: ['m'] } },
    '_x_', () => '||s||', URL,
  );
  expect(out).toBe('📅 \\_x\\_さんが全体の予定を作成しました｜\\[click\\]\\(https://evil.example\\) \\*\\*bold\\*\\*｜12/12(土) 19:00–23:00｜参加: \\|\\|s\\|\\|｜' + URL);
});

test('行頭の - もエスケープする', () => {
  const out = formatNotify(
    { kind: 'deleted', event: { title: '- a', start: '2026-12-12T19:00:00+09:00', end: '2026-12-12T23:00:00+09:00', attendeeEmails: [] } },
    'h', nameOf, URL,
  );
  expect(out).toContain('｜\\- a｜');
});
