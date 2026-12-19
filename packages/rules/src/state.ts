import { RAND_BAND, rand } from "./rand";
import { stageOf, type StageId } from "./stage";
import { VISITOR_KINDS, WAIT_LIMIT, type State, type Visitor, type VisitorKind } from "./types";

/** 難しさの段階。VISITOR_KINDS と同じ並びで、種類ごとの重みを持つ。 */
const PHASES: readonly { readonly until: number; readonly weights: readonly number[] }[] = [
  { until: 8, weights: [3, 4, 1, 0, 0, 0, 0] }, // 序盤: ターン 0〜7(気を遣う人は出ない)
  { until: 20, weights: [2, 3, 2, 2, 1, 2, 1] }, // 中盤: ターン 8〜19
  { until: Infinity, weights: [2, 3, 2, 2, 2, 3, 1] }, // 終盤: ターン 20 以上
];

/**
 * 通し番号(案内した人数)index 人目に受付へ来る人。段階ごとの重みで、乱数を1回だけ使って選ぶ。
 * 待たせるを使わなければ、通し番号とターンは等しい。
 */
export function visitorAt(seed: number, index: number): Visitor {
  const phase = PHASES.find((p) => index < p.until) as (typeof PHASES)[number];
  const total = phase.weights.reduce((a, b) => a + b, 0);
  const pick = Math.floor(rand(seed, index, RAND_BAND.visitor) * total);
  let acc = 0;
  for (const [i, weight] of phase.weights.entries()) {
    acc += weight;
    if (pick < acc) return { kind: VISITOR_KINDS[i] as VisitorKind };
  }
  throw new Error("抽選の重みが足りない");
}

/** 次に来る3人。状態に持たない。待たせるでは変わらず、案内すると1人ずつ繰り上がる。 */
export function upcoming(state: State): Visitor[] {
  return [1, 2, 3].map((k) => visitorAt(state.seed, state.guided + k));
}

/** 全区画が空き、受付に1人いる状態から始める。stage を省くとスコアアタック(状態にステージは持たない)。 */
export function createInitialState(seed: number, stage?: StageId): State {
  return {
    seed,
    ...(stage === undefined ? {} : { stage }),
    turn: 0,
    occupancy: Array.from({ length: stageOf(stage).placeCount }, () => null),
    reception: visitorAt(seed, 0),
    ended: null,
    waitsLeft: WAIT_LIMIT,
    guided: 0,
    served: 0,
  };
}
