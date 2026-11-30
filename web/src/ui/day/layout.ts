import { jstDayStart } from '../../domain/time';
import type { CalEvent } from '../../domain/types';

export type Placed = { event: CalEvent; top: number; height: number; lane: number; lanes: number };

const MIN = 60_000;
const DAY_MIN = 1440;

/**
 * 1 日（JST 0–24 時 = 1440 分）の列に並べる位置。top/height は分。
 * 日をまたぐ予定はその日の範囲で切り、重なる予定は lane で横に並べる。
 */
export function layoutColumn(events: CalEvent[], day: Date): Placed[] {
  const dayStart = jstDayStart(day).getTime();
  const clipped = events
    .map((event) => {
      const s = Math.max(0, (event.start.getTime() - dayStart) / MIN);
      const e = Math.min(DAY_MIN, (event.end.getTime() - dayStart) / MIN);
      return { event, s, e };
    })
    .filter((c) => (c.e > c.s && c.s < DAY_MIN) || (c.e === c.s && c.s < DAY_MIN && c.event.start.getTime() >= dayStart))
    .sort((a, b) => a.s - b.s || b.e - a.e);

  const out: Placed[] = [];
  let i = 0;
  while (i < clipped.length) {
    // 重なっている間は同じ塊
    let clusterEnd = clipped[i].e;
    let j = i + 1;
    while (j < clipped.length && clipped[j].s < clusterEnd) {
      clusterEnd = Math.max(clusterEnd, clipped[j].e);
      j++;
    }
    const laneEnds: number[] = [];
    const placed = clipped.slice(i, j).map((c) => {
      let lane = laneEnds.findIndex((end) => end <= c.s);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = c.e;
      return { event: c.event, top: c.s, height: c.e - c.s, lane, lanes: 0 };
    });
    for (const p of placed) p.lanes = laneEnds.length;
    out.push(...placed);
    i = j;
  }
  return out.sort((a, b) => a.top - b.top);
}
