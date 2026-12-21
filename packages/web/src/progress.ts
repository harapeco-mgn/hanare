import type { EndReason, Op, State } from "@hanare/rules";
import { darkness, resultTiming, type ResultTiming } from "./blackout";
import { ATTACK, layoutOfMode, nextAfterEnd, stageOfMode, type Mode } from "./course";
import type { Layout } from "./layout";
import { TURN_LEAD_MS, poseAt, type Pose } from "./effects";
import { Walkers, figuresAt, type Figure } from "./people";
import { Session } from "./session";
import { MAX_STEP_MS, advance, createTimer, remainingRatio } from "./timer";
import { exitDurationMs, walkDurationMs } from "./walk";

export type Stage = "title" | "playing" | "ended";

/** 隣り合いで終わったときの、先にいた人の振り向き。それ以外の終わりでは slot が null。 */
export interface TurnReveal {
  readonly slot: number | null;
  readonly pose: Pose;
  /** 振り向いてからの経過(ミリ秒)。まだ振り向いていないなら null。 */
  readonly sinceTurnMs: number | null;
}

/**
 * 画面の進行。title → playing → ended を順に進む純粋な状態機械。
 * 時計は持たず、経過は外から数字で渡される。種は外から渡される関数で決める。
 */
export class Game {
  readonly #newSeed: (mode: Mode) => number;
  readonly #onEnd: (state: State, record: readonly Op[]) => void;
  #stage: Stage = "title";
  #mode: Mode = ATTACK;
  #session: Session | null = null;
  #timer = createTimer(0);
  #endedMs = 0;
  /** 歩きの動きの時計。遊んでいる間と、隣り合いで終わってから2人が着くまで進む。 */
  #motionMs = 0;
  readonly #walkers = new Walkers();
  #lastGuided = -1;
  /** 終了から、案内した人と先にいた人の両方が着くまで(ミリ秒)。隣り合い以外は 0。 */
  #arriveWaitMs = 0;
  /** 終了の瞬間の動きの時計と、2人が着く時刻(動きの時計の値)。着いたら時計をこの値にぴったり揃える。 */
  #motionBaseMs = 0;
  #arriveMs = 0;

  constructor(
    newSeed: (mode: Mode) => number,
    onEnd: (state: State, record: readonly Op[]) => void = () => {},
  ) {
    this.#newSeed = newSeed;
    this.#onEnd = onEnd;
  }

  get stage(): Stage {
    return this.#stage;
  }

  /** 遊んでいる(最後に始めた)遊び方。 */
  get mode(): Mode {
    return this.#mode;
  }

  /** 遊び方に合う画面の配置。 */
  get layout(): Layout {
    return layoutOfMode(this.#mode);
  }

  /** 終わったあと「次へ」で進める遊び方(クリアしたステージの次)。なければ null。 */
  get next(): Mode | null {
    return nextAfterEnd(this.#mode, this.reason);
  }

  /** title の間は null。 */
  get session(): Session | null {
    return this.#session;
  }

  get timeFraction(): number {
    return remainingRatio(this.#timer);
  }

  /** 終了からの経過ミリ秒(終了前は 0)。暗転・結果・振り向きの時刻は、すべてこれから導く。 */
  get endedMs(): number {
    return this.#endedMs;
  }

  /** 歩きの動きの時計(ミリ秒)。制限時間の計測とは別。 */
  get motionMs(): number {
    return this.#motionMs;
  }

  /** 歩いている人と、区画の中の人。位置と姿は動きの時計と振り向きから決まる。 */
  figures(): readonly Figure[] {
    const reveal = this.reveal;
    return figuresAt(
      this.#walkers.visible(this.#motionMs),
      this.#motionMs,
      reveal.slot === null ? null : { slot: reveal.slot, pose: reveal.pose },
      this.layout,
    );
  }

  /** 隣り合いの振り向き。ルールの `turnedSlot` を見るだけで、隣の判定はしない。 */
  get reveal(): TurnReveal {
    const ended = this.#session?.state.ended;
    if (!this.#turned || ended?.reason !== "turned")
      return { slot: null, pose: "side", sinceTurnMs: null };
    const sinceArrival = this.#endedMs - this.#arriveWaitMs;
    const sinceTurn = sinceArrival - TURN_LEAD_MS;
    return {
      slot: ended.turnedSlot,
      pose: poseAt(sinceArrival),
      sinceTurnMs: sinceTurn >= 0 ? sinceTurn : null,
    };
  }

  get #turned(): boolean {
    return this.#stage === "ended" && this.#session?.state.ended?.reason === "turned";
  }

  /** 暗転・結果の起点。隣り合いは振り向きの時刻、それ以外は終了の瞬間。 */
  get #sinceStart(): number {
    return this.#turned ? this.#endedMs - this.#arriveWaitMs - TURN_LEAD_MS : this.#endedMs;
  }

  get reason(): EndReason | null {
    return this.#stage === "ended" ? (this.#session?.state.ended?.reason ?? null) : null;
  }

  /** 暗転の濃さ。終了前は 0。 */
  darkness(reducedMotion: boolean): number {
    const reason = this.reason;
    return reason === null ? 0 : darkness(reason, this.#sinceStart, reducedMotion);
  }

  /** 結果の出現と「もう一度」の有効。終了前はどちらも偽。 */
  timing(reducedMotion: boolean): ResultTiming {
    const reason = this.reason;
    return reason === null
      ? { visible: false, againEnabled: false }
      : resultTiming(reason, this.#sinceStart, reducedMotion);
  }

  /** 「はじめる」(スコアアタック)かステージの選択。title のときだけ有効。 */
  start(mode: Mode = ATTACK): boolean {
    if (this.#stage !== "title") return false;
    this.#begin(mode);
    return true;
  }

  /** 「もう一度」。結果が出て少し経った後だけ有効。タイトルを経ずに、同じ遊び方を新しい種で始める。 */
  again(reducedMotion: boolean): boolean {
    if (this.#stage !== "ended" || !this.timing(reducedMotion).againEnabled) return false;
    this.#begin(this.#mode);
    return true;
  }

  /** 「次へ」。規定人数に達して終わり、結果が出て少し経った後だけ有効。次のステージを始める。 */
  advance(reducedMotion: boolean): boolean {
    const next = this.next;
    if (next === null || !this.timing(reducedMotion).againEnabled) return false;
    this.#begin(next);
    return true;
  }

  /**
   * 遊び方を替えて、新しい種で始める。遊んでいる途中(いまの遊びは捨てる。記録には残らない)か、
   * 結果が出て少し経った後だけ有効。タイトルでは start を使う。
   */
  switchTo(mode: Mode, reducedMotion: boolean): boolean {
    const playing = this.#stage === "playing";
    const settled = this.#stage === "ended" && this.timing(reducedMotion).againEnabled;
    if (!playing && !settled) return false;
    this.#begin(mode);
    return true;
  }

  /** 結果が出て少し経った後に、タイトルへ戻る(ステージを選び直せる)。 */
  toTitle(reducedMotion: boolean): boolean {
    if (this.#stage !== "ended" || !this.timing(reducedMotion).againEnabled) return false;
    this.#session = null;
    this.#timer = createTimer(0);
    this.#endedMs = 0;
    this.#motionMs = 0;
    this.#walkers.reset();
    this.#stage = "title";
    return true;
  }

  /** 案内する。動きを減らす設定のときは歩きを省き、案内の瞬間に着いた扱いにする。 */
  place(slot: number, reducedMotion = false): boolean {
    if (this.#stage !== "playing" || this.#session === null) return false;
    const done = this.#session.place(slot);
    const layout = this.layout;
    if (done) {
      this.#lastGuided = slot;
      this.#walkers.sync(
        this.#session.state.occupancy,
        this.#motionMs,
        reducedMotion ? () => 0 : (slot) => walkDurationMs(slot, layout),
        reducedMotion ? () => 0 : (slot) => exitDurationMs(slot, layout),
      );
    }
    this.#checkEnd();
    return done;
  }

  /** 待たせる。動きを減らす設定のときは、帰る人も歩かず、帰った時点で消える。 */
  wait(reducedMotion = false): boolean {
    if (this.#stage !== "playing" || this.#session === null) return false;
    const done = this.#session.wait();
    const layout = this.layout;
    if (done) {
      this.#walkers.sync(
        this.#session.state.occupancy,
        this.#motionMs,
        (slot) => walkDurationMs(slot, layout),
        reducedMotion ? () => 0 : (slot) => exitDurationMs(slot, layout),
      );
    }
    this.#checkEnd();
    return done;
  }

  /** 時間を進める。1回の更新は MAX_STEP_MS まで。title の間は何も進まない。 */
  tick(deltaMs: number): void {
    const session = this.#session;
    if (session === null || this.#stage === "title") return;
    const step = Number.isFinite(deltaMs) ? Math.min(MAX_STEP_MS, Math.max(0, deltaMs)) : 0;
    if (this.#stage === "ended") {
      // 隣り合いで終わったときだけ、2人が着くまで歩きが進む。そのあとは止まったまま。
      // 差分を足し込むと浮動小数の誤差で到着の時刻に届かないことがあるので、毎回「起点 + 経過」で求め、着いたら到着の時刻そのものにする。
      this.#endedMs += step;
      this.#motionMs =
        this.#endedMs >= this.#arriveWaitMs ? this.#arriveMs : this.#motionBaseMs + this.#endedMs;
      return;
    }
    this.#motionMs += step;
    const tick = advance(this.#timer, session.state.turn, false, step);
    this.#timer = tick.timer;
    if (tick.timeout) session.timeout();
    this.#checkEnd();
  }

  #begin(mode: Mode): void {
    this.#mode = mode;
    this.#session = new Session(this.#newSeed(mode), stageOfMode(mode));
    this.#timer = createTimer(0);
    this.#endedMs = 0;
    this.#motionMs = 0;
    this.#arriveWaitMs = 0;
    this.#motionBaseMs = 0;
    this.#arriveMs = 0;
    this.#lastGuided = -1;
    this.#walkers.reset();
    this.#stage = "playing";
  }

  #checkEnd(): void {
    const session = this.#session;
    if (this.#stage !== "playing" || session === null || session.state.ended === null) return;
    this.#stage = "ended";
    this.#endedMs = 0;
    const ended = session.state.ended;
    this.#motionBaseMs = this.#motionMs;
    this.#arriveMs =
      ended.reason === "turned"
        ? Math.max(
            this.#motionMs,
            this.#walkers.arrivalAt(this.#lastGuided) ?? this.#motionMs,
            this.#walkers.arrivalAt(ended.turnedSlot) ?? this.#motionMs,
          )
        : this.#motionMs;
    this.#arriveWaitMs = this.#arriveMs - this.#motionBaseMs;
    this.#onEnd(session.state, session.record);
  }
}
