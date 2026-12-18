import { cleanup, fireEvent, render, screen, within } from '@solidjs/testing-library';
import type { Member } from '@community-calendar/shared';
import type { GroupEvent } from '../../domain/normalize';
import GroupEventList from './GroupEventList';

afterEach(cleanup);

const members: Member[] = [
  { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
  { email: 'a@example.com', name: 'A', color: '#2fb67c', calendarIds: ['a@example.com'] },
  { email: 'b@example.com', name: 'B', color: '#f2994a', calendarIds: ['b@example.com'] },
  { email: 'c@example.com', name: 'C', color: '#c45ad8', calendarIds: ['c@example.com'] },
];

type Resp = GroupEvent['attendees'][number]['response'];
const ge = (
  id: string,
  title: string,
  start: string,
  end: string,
  who: [string, Resp?][],
): GroupEvent => ({
  id,
  iCalUID: `${id}@google.com`,
  etag: '"1"',
  title,
  start: new Date(start),
  end: new Date(end),
  attendees: who.map(([email, response]) => ({ email, response: response ?? 'accepted' })),
  creatorEmail: 'me@example.com',
  updatedBy: null,
  updated: new Date('2026-11-30T00:00:00Z'),
});

// 並びは渡した順ではなく開始順
const december = [
  ge('e26', '忘年会の買い出し', '2026-12-26T13:00:00+09:00', '2026-12-26T17:00:00+09:00', [['a@example.com'], ['c@example.com']]),
  ge('e05', '映画（〇〇の新作）', '2026-12-05T13:00:00+09:00', '2026-12-05T17:00:00+09:00', [
    ['me@example.com'],
    ['a@example.com'],
    ['b@example.com'],
  ]),
  ge('e31', '年越し通話', '2026-12-31T22:00:00+09:00', '2027-01-01T00:00:00+09:00', [
    ['me@example.com'],
    ['a@example.com'],
    ['b@example.com'],
    ['c@example.com', 'declined'],
  ]),
  ge('e12', 'ボドゲ会', '2026-12-12T19:00:00+09:00', '2026-12-12T23:00:00+09:00', [
    ['me@example.com'],
    ['a@example.com'],
    ['b@example.com'],
    ['c@example.com'],
  ]),
];

const now = new Date('2026-12-14T12:00:00+09:00');

function setup(events: GroupEvent[], month = 12, canCreate = true) {
  const onCreate = vi.fn();
  const onOpen = vi.fn();
  render(() => (
    <GroupEventList
      month={month}
      events={events}
      members={members}
      viewerEmail="Me@Example.com"
      now={now}
      canCreate={canCreate}
      onCreate={onCreate}
      onOpen={onOpen}
    />
  ));
  return { onCreate, onOpen };
}

const rowOf = (title: string) => screen.getByText(title).closest('button')!;

test('GroupEventList: 見出し「12月の全体の予定（4件）」と［＋ 予定を作る］', () => {
  const { onCreate } = setup(december);
  expect(screen.getByRole('heading', { name: '12月の全体の予定（4件）' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '＋ 予定を作る' }));
  expect(onCreate).toHaveBeenCalledTimes(1);
});

test('GroupEventList: 本人が参加者なら「参加」、いなければ「不参加」、終わった予定は薄く「終了」', () => {
  const { onOpen } = setup(december);
  const rows = screen.getAllByRole('listitem').map((li) => li.querySelector('.gev-title')!.textContent);
  expect(rows).toEqual(['映画（〇〇の新作）', 'ボドゲ会', '忘年会の買い出し', '年越し通話']);

  const movie = rowOf('映画（〇〇の新作）');
  expect(within(movie).getByText('12/5(土)')).toBeTruthy();
  expect(within(movie).getByText('13:00–17:00')).toBeTruthy();
  expect(within(movie).getByText('参加')).toBeTruthy();
  expect(within(movie).getByText('終了')).toBeTruthy();
  expect(movie.classList.contains('gev-row--ended')).toBe(true);

  const shopping = rowOf('忘年会の買い出し');
  expect(within(shopping).getByText('12/26(土)')).toBeTruthy();
  expect(within(shopping).getByText('不参加')).toBeTruthy();
  expect(within(shopping).queryByText('終了')).toBeNull();
  expect(shopping.classList.contains('gev-row--ended')).toBe(false);

  const call = rowOf('年越し通話');
  expect(within(call).getByText('22:00–24:00')).toBeTruthy();
  expect(within(call).getByText('参加')).toBeTruthy();

  fireEvent.click(shopping);
  expect(onOpen).toHaveBeenCalledWith(december[0]);
});

test('GroupEventList: 「いいえ」の参加者のアイコンは薄く×付き', () => {
  setup(december);
  const call = rowOf('年越し通話');
  const icons = Array.from(call.querySelectorAll<HTMLElement>('.gev-att'));
  expect(icons.map((i) => i.dataset.response)).toEqual(['accepted', 'accepted', 'accepted', 'declined']);
  const declined = icons[3];
  expect(declined.getAttribute('aria-label')).toBe('C（いいえ）');
  const icon = (el: HTMLElement) => el.querySelector<HTMLElement>('.gev-att__icon')!;
  expect(icon(declined).style.opacity).toBe('0.3'); // アイコンだけ薄く、× ははっきり
  expect(declined.textContent).toContain('×');
  expect(icon(icons[0]).style.opacity).toBe('');
  expect(icons[0].textContent).not.toContain('×');
});

test('GroupEventList: 予定なし → 「この月の全体の予定はまだありません」と［＋ 予定を作る］', () => {
  const { onCreate } = setup([], 1);
  expect(screen.getByRole('heading', { name: '1月の全体の予定（0件）' })).toBeTruthy();
  expect(screen.getByText('この月の全体の予定はまだありません')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '＋ 予定を作る' }));
  expect(onCreate).toHaveBeenCalledTimes(1);
});

test('GroupEventList: 長いタイトルは1行で省略（…）される', () => {
  const long = 'とても長いタイトルの全体の予定です。'.repeat(5);
  setup([ge('long', long, '2026-12-20T10:00:00+09:00', '2026-12-20T12:00:00+09:00', [['me@example.com']])]);
  const title = screen.getByText(long);
  expect(title.style.whiteSpace).toBe('nowrap');
  expect(title.style.overflow).toBe('hidden');
  expect(title.style.textOverflow).toBe('ellipsis');
  expect(title.getAttribute('title')).toBe(long);
  expect((title.parentElement as HTMLElement).style.minWidth).toBe('0px'); // 縮められるように
});

test('GroupEventList: canCreate=false なら一覧にも空の月にも［＋ 予定を作る］が出ない', () => {
  setup(december, 12, false);
  expect(screen.queryByRole('button', { name: '＋ 予定を作る' })).toBeNull();
  cleanup();
  setup([], 12, false);
  expect(screen.getByText('この月の全体の予定はまだありません')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '＋ 予定を作る' })).toBeNull();
});

test('GroupEventList: 日付をまたぐ予定は終了にも日付を付ける', () => {
  setup([ge('trip', '温泉旅行', '2026-12-19T10:00:00+09:00', '2026-12-20T17:00:00+09:00', [['me@example.com']])]);
  const row = rowOf('温泉旅行');
  expect(within(row).getByText('12/19(土)')).toBeTruthy();
  expect(within(row).getByText('10:00–12/20(日) 17:00')).toBeTruthy();
});
