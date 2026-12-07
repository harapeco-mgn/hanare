import { timeLimitMs } from "@hanare/rules";

/** 1回の更新で進める時間の上限(ミリ秒)。タブが隠れていても、戻った瞬間に時間切れにならない。 */
export const MAX_STEP_MS = 100;

/** 現在のターンで計った時間。時計は持たず、経過は外から数字で渡される。 */
export interface Timer {
  readonly turn: number;
  readonly elapsedMs: number;
  /** 時間切れの合図を出し済みか。 */
  readonly fired: boolean;
}

export function createTimer(turn: number = 0): Timer {
  return { turn, elapsedMs: 0, fired: false };
}

/**
 * 時間を進める。ターンが変わったら計り直す(受付の人が同じでも)。
 * 制限に達したら、合図(timeout: true)を1回だけ出す。終了後は出さない。
 */
export function advance(
  timer: Timer,
  turn: number,
  ended: boolean,
  deltaMs: number,
): { readonly timer: Timer; readonly timeout: boolean } {
  if (turn !== timer.turn) return { timer: createTimer(turn), timeout: false };
  if (ended || timer.fired) return { timer, timeout: false };
  const step = Number.isFinite(deltaMs) ? Math.min(MAX_STEP_MS, Math.max(0, deltaMs)) : 0;
  const elapsedMs = timer.elapsedMs + step;
  if (elapsedMs >= timeLimitMs(turn)) {
    return { timer: { turn, elapsedMs, fired: true }, timeout: true };
  }
  return { timer: { turn, elapsedMs, fired: false }, timeout: false };
}

/** 制限時間に対する残りの割合(0〜1)。 */
export function remainingRatio(timer: Timer): number {
  const limit = timeLimitMs(timer.turn);
  return Math.min(1, Math.max(0, (limit - timer.elapsedMs) / limit));
}
