import { createInitialState } from "./state";
import type { StageId } from "./stage";
import { step } from "./step";
import type { Op, State } from "./types";

/**
 * 種と操作の列から、途中経過をすべて返す(先頭は開始時の状態)。
 * 置けない操作は状態を変えずに読み飛ばす(経過には同じ状態が入る)。
 */
export function play(seed: number, ops: readonly Op[], stage?: StageId): State[] {
  const trail: State[] = [createInitialState(seed, stage)];
  let current = trail[0] as State;
  for (const op of ops) {
    current = step(current, op).state;
    trail.push(current);
  }
  return trail;
}
