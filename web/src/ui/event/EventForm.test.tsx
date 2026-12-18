import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import type { Member } from '@community-calendar/shared';
import type { EventDraft } from '../../domain/eventForm';
import type { CalEvent } from '../../domain/types';
import EventForm from './EventForm';

afterEach(cleanup);

const members: Member[] = [
  { email: 'me@example.com', name: '自分', color: '#4f7cff', calendarIds: ['me@example.com'] },
  { email: 'a@example.com', name: 'A', color: '#2fb67c', calendarIds: ['a@example.com'] },
  { email: 'b@example.com', name: 'B', color: '#f2994a', calendarIds: ['b@example.com'] },
  { email: 'c@example.com', name: 'C', color: '#c45ad8', calendarIds: ['c@example.com'] },
];

const base: EventDraft = {
  title: 'ボドゲ会',
  startDate: '2026-12-12',
  startTime: '19:00',
  endDate: '2026-12-12',
  endTime: '23:00',
  attendeeEmails: ['me@example.com'],
};

const busy = (start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id: 'x',
  iCalUID: 'x@google.com',
  calendarId: 'cal',
  title: '仕事',
  start: new Date(start),
  end: new Date(end),
  allDay: false,
  busy: true,
  declined: false,
  group: false,
  ...extra,
});

function setup(initial: EventDraft = base, eventsByEmail: Record<string, CalEvent[]> = {}) {
  const [draft, setDraft] = createSignal(initial);
  const onSubmit = vi.fn();
  render(() => (
    <EventForm
      draft={draft()}
      onChange={setDraft}
      members={members}
      eventsByEmail={eventsByEmail}
      submitLabel="作成して招待を送る"
      onSubmit={onSubmit}
    />
  ));
  const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
  const submit = () => screen.getByRole('button', { name: '作成して招待を送る' }) as HTMLButtonElement;
  return { draft, onSubmit, box, submit };
}

test('EventForm:［全員参加］で全員チェック、もう一度で全員外れる', () => {
  const { draft, box } = setup();
  expect(box('自分').checked).toBe(true);
  expect(box('A').checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '全員参加' }));
  expect(members.every((m) => box(m.name).checked)).toBe(true);
  expect(draft().attendeeEmails).toEqual(['me@example.com', 'a@example.com', 'b@example.com', 'c@example.com']);
  // 一人だけ外す
  fireEvent.click(box('B'));
  expect(box('B').checked).toBe(false);
  expect(draft().attendeeEmails).toEqual(['me@example.com', 'a@example.com', 'c@example.com']);
  fireEvent.click(screen.getByRole('button', { name: '全員参加' }));
  fireEvent.click(screen.getByRole('button', { name: '全員参加' }));
  expect(members.every((m) => !box(m.name).checked)).toBe(true);
  expect(draft().attendeeEmails).toEqual([]);
});

test('EventForm: 予定がある参加者に「この時間に予定あり」と注意書き「○○はこの時間に予定があります。このまま作成すると、予定が重なった状態で追加されます（既存の予定は消えません）」', () => {
  const { box } = setup(
    { ...base, attendeeEmails: ['me@example.com', 'b@example.com'] },
    {
      'b@example.com': [busy('2026-12-12T20:00:00+09:00', '2026-12-12T22:00:00+09:00')],
      // 空き時間表示・時間外の予定は数えない
      'a@example.com': [
        busy('2026-12-12T20:00:00+09:00', '2026-12-12T21:00:00+09:00', { busy: false }),
        busy('2026-12-12T10:00:00+09:00', '2026-12-12T12:00:00+09:00'),
      ],
    },
  );
  const rowOf = (name: string) => box(name).closest('.ev-member')!;
  expect(rowOf('B').textContent).toContain('この時間に予定あり');
  expect(rowOf('A').textContent).not.toContain('この時間に予定あり');
  expect(rowOf('自分').textContent).not.toContain('この時間に予定あり');
  expect(
    screen.getByText(
      'Bはこの時間に予定があります。このまま作成すると、予定が重なった状態で追加されます（既存の予定は消えません）',
    ),
  ).toBeTruthy();
  // 外せば注意書きは消える
  fireEvent.click(box('B'));
  expect(screen.queryByText(/はこの時間に予定があります/)).toBeNull();
});

test('EventForm: 参加者0人・タイトル空・終了が開始以前なら保存できない', () => {
  const { box, submit, onSubmit } = setup();
  expect(submit().disabled).toBe(false);
  fireEvent.click(submit());
  expect(onSubmit).toHaveBeenCalledTimes(1);

  fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: '   ' } });
  expect(submit().disabled).toBe(true);
  expect(screen.getByText('タイトルを入力してください')).toBeTruthy();
  fireEvent.input(screen.getByLabelText('タイトル'), { target: { value: 'ボドゲ会' } });
  expect(submit().disabled).toBe(false);

  fireEvent.input(screen.getByLabelText('終了時刻'), { target: { value: '19:00' } });
  expect(submit().disabled).toBe(true);
  expect(screen.getByText('終了日時は開始日時より後にしてください')).toBeTruthy();
  fireEvent.input(screen.getByLabelText('終了時刻'), { target: { value: '21:00' } });
  expect(submit().disabled).toBe(false);

  fireEvent.click(box('自分'));
  expect(submit().disabled).toBe(true);
  expect(screen.getByText('参加メンバーを1人以上選んでください')).toBeTruthy();
  fireEvent.click(submit());
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });

test('EventForm: 開始と終了それぞれに日付と時刻があり、日付をまたぐ予定を作れる', () => {
  const { draft, submit } = setup();
  expect([field('開始日').value, field('開始時刻').value]).toEqual(['2026-12-12', '19:00']);
  expect([field('終了日').value, field('終了時刻').value]).toEqual(['2026-12-12', '23:00']);
  type('終了時刻', '02:00');
  expect(submit().disabled).toBe(true);
  type('終了日', '2026-12-13');
  expect(submit().disabled).toBe(false);
  expect(draft()).toMatchObject({ startDate: '2026-12-12', startTime: '19:00', endDate: '2026-12-13', endTime: '02:00' });
});

test('EventForm: 開始日を変えると終了日も同じ日数だけ動く。終了日を変えても開始日は動かない', () => {
  const { draft } = setup();
  type('開始日', '2026-12-31');
  expect(draft()).toMatchObject({ startDate: '2026-12-31', endDate: '2026-12-31' });
  type('終了日', '2027-01-02');
  expect(draft()).toMatchObject({ startDate: '2026-12-31', endDate: '2027-01-02' });
  type('開始日', '2027-01-01');
  expect(draft()).toMatchObject({ startDate: '2027-01-01', endDate: '2027-01-03' });
});

test('EventForm: 開始日をいったん空にして選び直しても、終了日が置き去りにならない', () => {
  const { draft, submit } = setup();
  type('開始日', '');
  expect(submit().disabled).toBe(true);
  type('開始日', '2026-12-05');
  expect(draft()).toMatchObject({ startDate: '2026-12-05', endDate: '2026-12-05' });
  expect(submit().disabled).toBe(false);
});
