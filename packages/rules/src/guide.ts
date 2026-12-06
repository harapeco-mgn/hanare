import { neighborsOf } from "./neighbors";
import { visitorAt } from "./state";
import {
  GREENHOUSE,
  PLACE_COUNT,
  VISITOR_TURNS,
  type Guide,
  type GuideResult,
  type Occupancy,
  type State,
} from "./types";

/** 距離1のうち、使用中の区画。左側が先。 */
function occupiedNeighbors(occupancy: Occupancy, slot: number): number[] {
  return neighborsOf(slot, 1).filter((n) => occupancy[n] !== null);
}

/** 案内した人以外の残りターンを1減らし、0 になった区画を空ける。 */
function ageOccupancy(occupancy: Occupancy): Occupancy {
  return occupancy.map((o) =>
    o === null || o.turnsLeft <= 1 ? null : { kind: o.kind, turnsLeft: o.turnsLeft - 1 },
  );
}

/**
 * 受付の人を place(区画 0〜7、温室 8)へ案内する。
 * 隣り合いの判定は、残りターンを減らす前の占有で行う。
 * 置けない案内は状態を変えず、理由つきで返す。
 */
export function guide(state: State, place: Guide): GuideResult {
  if (state.ended !== null) return { valid: false, reason: "ended", state };
  if (!Number.isInteger(place) || place < 0 || place >= PLACE_COUNT) {
    return { valid: false, reason: "out-of-range", state };
  }
  if (state.occupancy[place] !== null) return { valid: false, reason: "occupied", state };

  const turned = place === GREENHOUSE ? [] : occupiedNeighbors(state.occupancy, place);
  const aged = ageOccupancy(state.occupancy);
  const occupancy = aged.map((o, i) =>
    i === place
      ? { kind: state.reception.kind, turnsLeft: VISITOR_TURNS[state.reception.kind] }
      : o,
  );
  const turn = state.turn + 1;
  const first = turned[0];
  return {
    valid: true,
    state: {
      seed: state.seed,
      turn,
      occupancy,
      reception: visitorAt(state.seed, turn),
      ended: first === undefined ? null : { turnedSlot: first },
    },
  };
}
