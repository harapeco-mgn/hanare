import { ageOccupancy, clearedAt, countLeft, guide } from "./guide";
import type { GuideResult, Op, State } from "./types";

/** 待たせる。3回目は誰も減らさず、ターンも進めずに終わる。1・2回目で規定人数に達したらクリア。 */
function wait(state: State): GuideResult {
  if (state.ended !== null) return { valid: false, reason: "ended", state };
  if (state.waitsLeft <= 1) {
    return { valid: true, state: { ...state, waitsLeft: 0, ended: { reason: "exhausted" } } };
  }
  const occupancy = ageOccupancy(state.occupancy, -1, state.seed, state.turn, state.stage);
  const served = state.served + countLeft(state.occupancy, occupancy);
  return {
    valid: true,
    state: {
      ...state,
      turn: state.turn + 1,
      occupancy,
      waitsLeft: state.waitsLeft - 1,
      served,
      ended: clearedAt(state.stage, served),
    },
  };
}

/** 時間切れ。画面が計った結果を渡す。終わりにするだけで、ほかは動かさない。 */
function timeout(state: State): GuideResult {
  if (state.ended !== null) return { valid: false, reason: "ended", state };
  return { valid: true, state: { ...state, ended: { reason: "timeout" } } };
}

/**
 * 操作を1つ適用する。区画の番号は案内(温室の番号はステージによる)、"w" は待たせる、"t" は時間切れ。
 * 置けない操作は状態を変えず、理由つきで返す。
 */
export function step(state: State, op: Op): GuideResult {
  if (op === "w") return wait(state);
  if (op === "t") return timeout(state);
  if (typeof op !== "number") return { valid: false, reason: "bad-op", state };
  return guide(state, op);
}
