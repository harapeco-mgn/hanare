import type { StageId } from "./stage";

/** スコアアタック(8 区画)の、区画は 0〜7、温室は 8。ステージ制のステージは stage.ts の定義に従う。 */
export const SLOT_COUNT = 8;
export const GREENHOUSE = 8;
export const PLACE_COUNT = 9;

/**
 * 来訪者の種類。
 * 残りターン型: student / worker / elder / hanami / careful。
 * careful は、2 つ先の区画に人がいると、残りが 2 以上のとき 1 回だけ帰るのが 1 ターン遅れる(guide.ts)。
 * 確率型: phone / scroll(残りターンを持たず、案内のたびに確率で帰るか決まる)。
 */
export type VisitorKind =
  "student" | "worker" | "elder" | "phone" | "scroll" | "hanami" | "careful";

export const VISITOR_KINDS: readonly VisitorKind[] = [
  "student",
  "worker",
  "elder",
  "phone",
  "scroll",
  "hanami",
  "careful",
];

/** 残りターンの初期値。確率型は null。 */
export const VISITOR_TURNS: Readonly<Record<VisitorKind, number | null>> = {
  student: 1,
  worker: 3,
  elder: 5,
  phone: null,
  scroll: null,
  hanami: 4,
  careful: 3,
};

/** 1ターンごとに帰る確率。残りターン型は null。 */
export const VISITOR_CHANCE: Readonly<Record<VisitorKind, number | null>> = {
  student: null,
  worker: null,
  elder: null,
  phone: 0.35,
  scroll: 0.2,
  hanami: null,
  careful: null,
};

/** 受付にいる人。 */
export interface Visitor {
  readonly kind: VisitorKind;
}

/** 区画か温室にいる人(向かっている途中の人も同じ型)。確率型の turnsLeft は null。 */
export interface Occupant {
  readonly kind: VisitorKind;
  readonly turnsLeft: number | null;
  /** 気を遣う人が、遅れを使い切った印。付いたあとは、2 つ先に人がいても遅れない。付く前は持たない。 */
  readonly delayed?: boolean;
}

/** 区画の番号順に、最後が温室。空きは null。スコアアタックでは 0〜7 が区画、8 が温室。 */
export type Occupancy = readonly (Occupant | null)[];

/** 終わりの理由。1つの操作が立てる理由は1つ。 */
export type Ended =
  | { readonly reason: "turned"; readonly turnedSlot: number }
  | { readonly reason: "timeout" }
  | { readonly reason: "exhausted" }
  /** 規定人数のあるステージで、帰った人が規定人数に達した。 */
  | { readonly reason: "cleared" };

export type EndReason = Ended["reason"];

/** 待たせるを使える回数(通算)。 */
export const WAIT_LIMIT = 3;

export interface State {
  readonly seed: number;
  /** ステージ。スコアアタックのときは持たない。 */
  readonly stage?: StageId;
  /** 進んだ回数。案内と、待たせるの1・2回目で進む。 */
  readonly turn: number;
  readonly occupancy: Occupancy;
  readonly reception: Visitor;
  readonly ended: Ended | null;
  /** 待たせるの残り回数(0〜3)。 */
  readonly waitsLeft: number;
  /** 案内した人数(通し番号)。受付の人と抽選の段階はこれで決まる。 */
  readonly guided: number;
  /** 帰った人の数(点数)。 */
  readonly served: number;
}

/** 案内する先(0〜8)。 */
export type Guide = number;

/** 操作: 0〜7 が区画、8 が温室、"w" が待たせる、"t" が時間切れ。 */
export type Op = Guide | "w" | "t";

export type InvalidReason = "out-of-range" | "occupied" | "ended" | "bad-op";

export type GuideResult =
  | { readonly valid: true; readonly state: State }
  | { readonly valid: false; readonly reason: InvalidReason; readonly state: State };
