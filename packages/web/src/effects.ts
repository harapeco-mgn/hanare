/** 画面だけの演出の時間(ミリ秒)。ルールの計算・記録・制限時間には関わらない。仮値。 */
export const HITSTOP_MS = 150;
export const SHRUG_MS = 100;
/** 着いてから振り向くまで。 */
export const TURN_LEAD_MS = HITSTOP_MS + SHRUG_MS;
export const DOT_INTERVAL_MS = 80;
export const POP_MS = 80;
export const POP_SCALE = 1.5;
export const DOT_COUNT = 3;
export const SINK_MS = 80;
export const SHAKE_MS = 120;
const SHAKE_STEP_MS = 30;

export type Pose = "side" | "shrug" | "front";

/** 着いてからの経過で、画面の動きを止めている間か。 */
export function isHitStop(sinceArrivalMs: number): boolean {
  return sinceArrivalMs >= 0 && sinceArrivalMs < HITSTOP_MS;
}

/** 隣り合いで終わるとき、先にいた人の姿勢。着いてからの経過で決まる。 */
export function poseAt(sinceArrivalMs: number): Pose {
  if (!(sinceArrivalMs >= HITSTOP_MS)) return "side";
  return sinceArrivalMs < TURN_LEAD_MS ? "shrug" : "front";
}

export interface BubbleState {
  /** 見えている点の数(0〜3)。 */
  readonly dots: number;
  /** いちばん新しい点の大きさの倍率(1〜1.5)。 */
  readonly scale: number;
}

/**
 * 振り向いてからの経過で、吹き出しの点の数と大きさを返す。
 * 動きを減らす設定のときは、3つを一度に出し、大きさは変えない。
 */
export function bubbleDots(sinceTurnMs: number, reducedMotion: boolean): BubbleState {
  if (!(sinceTurnMs >= 0)) return { dots: 0, scale: 1 };
  if (reducedMotion) return { dots: DOT_COUNT, scale: 1 };
  const dots = Math.min(DOT_COUNT, Math.floor(sinceTurnMs / DOT_INTERVAL_MS) + 1);
  const age = sinceTurnMs - (dots - 1) * DOT_INTERVAL_MS;
  const scale = age < POP_MS ? 1 + (POP_SCALE - 1) * (1 - age / POP_MS) : 1;
  return { dots, scale };
}

export type PressKind = "sink" | "shake";

export interface Shift {
  readonly dx: number;
  readonly dy: number;
}

const NONE: Shift = { dx: 0, dy: 0 };

/** 押してからの経過で、その区画の絵のずれ。押せたら沈み、押せなかったら震える。 */
export function pressOffset(kind: PressKind, ageMs: number, reducedMotion: boolean): Shift {
  if (reducedMotion || !(ageMs >= 0)) return NONE;
  if (kind === "sink") return ageMs < SINK_MS ? { dx: 0, dy: 1 } : NONE;
  if (ageMs >= SHAKE_MS) return NONE;
  return { dx: Math.floor(ageMs / SHAKE_STEP_MS) % 2 === 0 ? 1 : -1, dy: 0 };
}
