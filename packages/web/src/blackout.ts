import type { EndReason } from "@hanare/rules";

/** 隣り合いのときだけ、暗くなる前に振り向きと「……」を見せる静止(ミリ秒)。 */
export const HOLD_MS = 600;
/** 暗くなるまでの時間(ミリ秒)。 */
export const FADE_MS = 1200;
/** 最終の濃さ(0〜1)。 */
export const MAX_DARKNESS = 0.6;
/** 暗転が終わってから結果が出るまで(ミリ秒)。 */
export const RESULT_DELAY_MS = 200;
/** 結果が出てから「もう一度」が押せるまで(ミリ秒)。 */
export const AGAIN_DELAY_MS = 500;

/** 規定人数に達して終わったとき、暗くせずに結果が出るまで(ミリ秒)。 */
export const CLEARED_DELAY_MS = 600;

/** 経過ミリ秒を 0 以上の有限の数にする(負・NaN は 0)。 */
function clean(elapsedMs: number): number {
  return Number.isNaN(elapsedMs) ? 0 : Math.max(0, elapsedMs);
}

function holdOf(reason: EndReason): number {
  return reason === "turned" ? HOLD_MS : 0;
}

/**
 * 終了からの経過ミリ秒と終了理由から、暗転の濃さ(0〜最終の濃さ)を返す。
 * 規定人数に達した終わりは暗くしない(0 のまま)。動きは濃さの変化だけ。reducedMotion のときは、静止の後に最終の濃さへ即座に切り替える。
 */
export function darkness(reason: EndReason, elapsedMs: number, reducedMotion: boolean): number {
  if (reason === "cleared") return 0;
  const t = clean(elapsedMs) - holdOf(reason);
  if (t <= 0) return 0;
  if (reducedMotion) return MAX_DARKNESS;
  const ratio = Math.min(1, t / FADE_MS);
  return MAX_DARKNESS * (1 - (1 - ratio) * (1 - ratio));
}

/** 結果が出る経過ミリ秒。 */
export function resultAppearsAt(reason: EndReason, reducedMotion: boolean): number {
  if (reason === "cleared") return reducedMotion ? 0 : CLEARED_DELAY_MS;
  return holdOf(reason) + (reducedMotion ? 0 : FADE_MS + RESULT_DELAY_MS);
}

export interface ResultTiming {
  readonly visible: boolean;
  /** 「もう一度」が押せる。 */
  readonly againEnabled: boolean;
}

export function resultTiming(
  reason: EndReason,
  elapsedMs: number,
  reducedMotion: boolean,
): ResultTiming {
  const elapsed = clean(elapsedMs);
  const appears = resultAppearsAt(reason, reducedMotion);
  return { visible: elapsed >= appears, againEnabled: elapsed >= appears + AGAIN_DELAY_MS };
}
