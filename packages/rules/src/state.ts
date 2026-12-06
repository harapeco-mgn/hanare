import { RAND_BAND, rand } from "./rand";
import { PLACE_COUNT, VISITOR_KINDS, type State, type Visitor } from "./types";

/** そのターンに受付へ来る人。序盤の3種を均等に選ぶ。 */
export function visitorAt(seed: number, turn: number): Visitor {
  const i = Math.floor(rand(seed, turn, RAND_BAND.visitor) * VISITOR_KINDS.length);
  return { kind: VISITOR_KINDS[i] as Visitor["kind"] };
}

/** 全区画が空き、受付に1人いる状態から始める。 */
export function createInitialState(seed: number): State {
  return {
    seed,
    turn: 0,
    occupancy: Array.from({ length: PLACE_COUNT }, () => null),
    reception: visitorAt(seed, 0),
    ended: null,
  };
}
