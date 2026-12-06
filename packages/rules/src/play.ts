import { guide } from "./guide";
import { createInitialState } from "./state";
import type { Guide, State } from "./types";

/**
 * 種と操作の列から、途中経過をすべて返す(先頭は開始時の状態)。
 * 置けない操作は状態を変えずに読み飛ばす(経過には同じ状態が入る)。
 */
export function play(seed: number, ops: readonly Guide[]): State[] {
  const trail: State[] = [createInitialState(seed)];
  let current = trail[0] as State;
  for (const op of ops) {
    current = guide(current, op).state;
    trail.push(current);
  }
  return trail;
}
