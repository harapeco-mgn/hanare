import { neighborsOf } from "./neighbors";
import { stageOf, type StageId } from "./stage";
import { visitorAt } from "./state";
import { RAND_BAND, rand } from "./rand";
import {
  VISITOR_CHANCE,
  VISITOR_TURNS,
  type Ended,
  type Guide,
  type GuideResult,
  type Occupancy,
  type Occupant,
  type State,
  type VisitorKind,
} from "./types";

/** 距離1のうち、使用中の区画。左側が先。 */
function occupiedNeighbors(
  occupancy: Occupancy,
  slot: number,
  stage: StageId | undefined,
): number[] {
  return neighborsOf(slot, 1, stage).filter((n) => occupancy[n] !== null);
}

/**
 * 案内した瞬間(残りターンを減らす前)の占有で、使用中の隣を分類する。
 * immediate: その場で終わる隣。chance: 神頼みの候補(確率型)。
 * あと1の人(入れ違い)と、お花見帰り同士は数えない。いずれも左側が先。
 */
function classify(
  occupancy: Occupancy,
  place: number,
  newKind: VisitorKind,
  stage: StageId | undefined,
): { immediate: number[]; chance: number[] } {
  const immediate: number[] = [];
  const chance: number[] = [];
  if (place === stageOf(stage).greenhouse) return { immediate, chance };
  for (const n of occupiedNeighbors(occupancy, place, stage)) {
    const o = occupancy[n] as Occupant;
    if (o.turnsLeft === 1) continue;
    if (newKind === "hanami" && o.kind === "hanami") continue;
    if (o.turnsLeft === null) chance.push(n);
    else immediate.push(n);
  }
  return { immediate, chance };
}

/** 区画 slot の 2 つ先(左右)に、案内した瞬間の占有で人がいるか。温室は並びに入れない。 */
function hasPersonTwoAway(
  occupancy: Occupancy,
  place: number,
  slot: number,
  stage: StageId | undefined,
): boolean {
  return neighborsOf(slot, 2, stage).some((n) => n === place || occupancy[n] !== null);
}

/**
 * 案内した人以外の全員を1ターン進める。残りターン型は1減らして 0 になれば空け、
 * 確率型は rand(種, 案内前のターン, 1000 + 番号) が確率より小さければ空ける。
 * 気を遣う人は、残りが 2 以上で、2 つ先に人がいる(案内した先も含む。減らす前の占有で見る)とき、
 * まだ遅れていなければ、そのターンは減らさず遅れ済みの印を付ける(遅れは 1 人 1 回まで)。
 * 印が付いたあとは、2 つ先に人がいても普通に減らす。残りが 1 の人は、あと1の保証のため、必ず帰る。
 */
export function ageOccupancy(
  occupancy: Occupancy,
  place: number,
  seed: number,
  turn: number,
  stage?: StageId,
): Occupancy {
  return occupancy.map((o, i) => {
    if (o === null || i === place) return o;
    if (o.turnsLeft === null) {
      const chance = VISITOR_CHANCE[o.kind] as number;
      return rand(seed, turn, RAND_BAND.chance + i) < chance
        ? null
        : { kind: o.kind, turnsLeft: null };
    }
    if (o.turnsLeft <= 1) return null;
    if (
      o.kind === "careful" &&
      o.delayed !== true &&
      hasPersonTwoAway(occupancy, place, i, stage)
    ) {
      return { kind: o.kind, turnsLeft: o.turnsLeft, delayed: true };
    }
    const next = { kind: o.kind, turnsLeft: o.turnsLeft - 1 };
    return o.delayed === true ? { ...next, delayed: true } : next;
  });
}

/**
 * 受付の人を place(区画は 0 から区画数 - 1、温室は区画数の番号。スコアアタックでは 0〜7 と 8)へ案内する。
 * 隣り合いの判定は、残りターンを減らす前の占有で行う。神頼みの結果も同じ案内の中で決まる。
 * 置けない案内は状態を変えず、理由つきで返す。
 */
export function guide(state: State, place: Guide): GuideResult {
  if (state.ended !== null) return { valid: false, reason: "ended", state };
  if (!Number.isInteger(place) || place < 0 || place >= stageOf(state.stage).placeCount) {
    return { valid: false, reason: "out-of-range", state };
  }
  if (state.occupancy[place] !== null) return { valid: false, reason: "occupied", state };

  const newKind = state.reception.kind;
  const { immediate, chance } = classify(state.occupancy, place, newKind, state.stage);
  const aged = ageOccupancy(state.occupancy, place, state.seed, state.turn, state.stage);
  const occupancy = aged.map((o, i) =>
    i === place ? { kind: newKind, turnsLeft: VISITOR_TURNS[newKind] } : o,
  );
  const turnedSlot = immediate[0] ?? chance.find((n) => occupancy[n] !== null);
  const guided = state.guided + 1;
  const served = state.served + countLeft(state.occupancy, aged);
  // 振り向かれる(失敗)と規定人数(クリア)が同じ案内で重なったら、振り向かれるが先。
  const ended: Ended | null =
    turnedSlot === undefined ? clearedAt(state.stage, served) : { reason: "turned", turnedSlot };
  return {
    valid: true,
    state: {
      seed: state.seed,
      ...(state.stage === undefined ? {} : { stage: state.stage }),
      turn: state.turn + 1,
      occupancy,
      reception: visitorAt(state.seed, guided),
      ended,
      waitsLeft: state.waitsLeft,
      guided,
      served,
    },
  };
}

/** 減算の前後を比べて、帰った(空いた)人の数を数える。 */
export function countLeft(before: Occupancy, after: Occupancy): number {
  return before.filter((o, i) => o !== null && after[i] === null).length;
}

/** 帰った人が規定人数に達していれば、クリアで終わり。規定人数のない盤面(スコアアタック)は終わらない。 */
export function clearedAt(stage: StageId | undefined, served: number): Ended | null {
  const clearAt = stageOf(stage).clearAt;
  return clearAt !== null && served >= clearAt ? { reason: "cleared" } : null;
}
