import { stageOf, type StageId } from "./stage";

/**
 * 区画 slot から、近接の表の上で distance だけ離れた区画の番号(昇順)。
 * 離れ具合は、近接の表をたどった最短の歩数。温室は区画の並びに含めない。温室を渡すと空になる。
 * stage を省くとスコアアタックの盤面。
 */
export function neighborsOf(slot: number, distance: number, stage?: StageId): number[] {
  const def = stageOf(stage);
  if (!Number.isInteger(slot) || slot < 0 || slot >= def.slotCount) return [];
  if (!Number.isInteger(distance) || distance < 1) return [];
  const dist = new Map<number, number>([[slot, 0]]);
  let frontier = [slot];
  for (let d = 1; d <= distance && frontier.length > 0; d++) {
    const next: number[] = [];
    for (const from of frontier) {
      for (const to of def.adjacency[from] as readonly number[]) {
        if (!dist.has(to)) {
          dist.set(to, d);
          next.push(to);
        }
      }
    }
    frontier = next;
  }
  return frontier.sort((a, b) => a - b);
}
