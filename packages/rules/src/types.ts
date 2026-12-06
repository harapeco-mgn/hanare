/** 区画は 0〜7、温室は 8。 */
export const SLOT_COUNT = 8;
export const GREENHOUSE = 8;
export const PLACE_COUNT = 9;

/** 序盤の来訪者。残りターンの初期値は VISITOR_TURNS で決まる。 */
export type VisitorKind = "student" | "worker" | "elder";

export const VISITOR_KINDS: readonly VisitorKind[] = ["student", "worker", "elder"];

export const VISITOR_TURNS: Readonly<Record<VisitorKind, number>> = {
  student: 1,
  worker: 3,
  elder: 5,
};

/** 受付にいる人。 */
export interface Visitor {
  readonly kind: VisitorKind;
}

/** 区画か温室にいる人(向かっている途中の人も同じ型)。 */
export interface Occupant {
  readonly kind: VisitorKind;
  readonly turnsLeft: number;
}

/** 0〜7 が区画、8 が温室。空きは null。 */
export type Occupancy = readonly (Occupant | null)[];

/** 振り向かれて終わった状態。振り向いた人のいる区画の番号を持つ。 */
export interface Ended {
  readonly turnedSlot: number;
}

export interface State {
  readonly seed: number;
  readonly turn: number;
  readonly occupancy: Occupancy;
  readonly reception: Visitor;
  readonly ended: Ended | null;
}

/** 操作: 案内する先(0〜8)。 */
export type Guide = number;

export type InvalidReason = "out-of-range" | "occupied" | "ended";

export type GuideResult =
  | { readonly valid: true; readonly state: State }
  | { readonly valid: false; readonly reason: InvalidReason; readonly state: State };
