import type { EndReason, State } from "@hanare/rules";
import { darkness, resultTiming, type ResultTiming } from "./blackout";
import { Session } from "./session";
import { MAX_STEP_MS, advance, createTimer, remainingRatio } from "./timer";

export type Stage = "title" | "playing" | "ended";

/**
 * 画面の進行。title → playing → ended を順に進む純粋な状態機械。
 * 時計は持たず、経過は外から数字で渡される。種は外から渡される関数で決める。
 */
export class Game {
  readonly #newSeed: () => number;
  readonly #onEnd: (state: State) => void;
  #stage: Stage = "title";
  #session: Session | null = null;
  #timer = createTimer(0);
  #endedMs = 0;

  constructor(newSeed: () => number, onEnd: (state: State) => void = () => {}) {
    this.#newSeed = newSeed;
    this.#onEnd = onEnd;
  }

  get stage(): Stage {
    return this.#stage;
  }

  /** title の間は null。 */
  get session(): Session | null {
    return this.#session;
  }

  get timeFraction(): number {
    return remainingRatio(this.#timer);
  }

  /** 終了からの経過ミリ秒(終了前は 0)。 */
  get endedMs(): number {
    return this.#endedMs;
  }

  get reason(): EndReason | null {
    return this.#stage === "ended" ? (this.#session?.state.ended?.reason ?? null) : null;
  }

  /** 暗転の濃さ。終了前は 0。 */
  darkness(reducedMotion: boolean): number {
    const reason = this.reason;
    return reason === null ? 0 : darkness(reason, this.#endedMs, reducedMotion);
  }

  /** 結果の出現と「もう一度」の有効。終了前はどちらも偽。 */
  timing(reducedMotion: boolean): ResultTiming {
    const reason = this.reason;
    return reason === null
      ? { visible: false, againEnabled: false }
      : resultTiming(reason, this.#endedMs, reducedMotion);
  }

  /** 「はじめる」。title のときだけ有効。 */
  start(): boolean {
    if (this.#stage !== "title") return false;
    this.#begin();
    return true;
  }

  /** 「もう一度」。結果が出て少し経った後だけ有効。タイトルを経ずに新しい種で始める。 */
  again(reducedMotion: boolean): boolean {
    if (this.#stage !== "ended" || !this.timing(reducedMotion).againEnabled) return false;
    this.#begin();
    return true;
  }

  place(slot: number): boolean {
    if (this.#stage !== "playing" || this.#session === null) return false;
    const done = this.#session.place(slot);
    this.#checkEnd();
    return done;
  }

  wait(): boolean {
    if (this.#stage !== "playing" || this.#session === null) return false;
    const done = this.#session.wait();
    this.#checkEnd();
    return done;
  }

  /** 時間を進める。1回の更新は MAX_STEP_MS まで。title の間は何も進まない。 */
  tick(deltaMs: number): void {
    const session = this.#session;
    if (session === null || this.#stage === "title") return;
    const step = Number.isFinite(deltaMs) ? Math.min(MAX_STEP_MS, Math.max(0, deltaMs)) : 0;
    if (this.#stage === "ended") {
      this.#endedMs += step;
      return;
    }
    const tick = advance(this.#timer, session.state.turn, false, step);
    this.#timer = tick.timer;
    if (tick.timeout) session.timeout();
    this.#checkEnd();
  }

  #begin(): void {
    this.#session = new Session(this.#newSeed());
    this.#timer = createTimer(0);
    this.#endedMs = 0;
    this.#stage = "playing";
  }

  #checkEnd(): void {
    const session = this.#session;
    if (this.#stage !== "playing" || session === null || session.state.ended === null) return;
    this.#stage = "ended";
    this.#endedMs = 0;
    this.#onEnd(session.state);
  }
}
