import { MASTER_GAIN_DEFAULT, MASTER_GAIN_MAX, notesInWindow } from "./bgm";

/** 実ブラウザの音の窓口と同じ形の、必要な分だけの型。本物との接続は dom/audio.ts。 */
export interface ParamLike {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
  cancelScheduledValues(time: number): unknown;
}
interface NodeLike {
  connect(to: unknown): unknown;
  disconnect(): unknown;
}
export interface GainLike extends NodeLike {
  readonly gain: ParamLike;
}
export interface OscLike extends NodeLike {
  type: string;
  readonly frequency: ParamLike;
  start(time: number): unknown;
  stop(time: number): unknown;
}
export interface CtxLike {
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  createGain(): GainLike;
  createOscillator(): OscLike;
}
export interface TimersLike {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const TICK_MS = 50;
const LOOKAHEAD_SEC = 0.25;
const ATTACK_SEC = 0.02;
const MUTE_RAMP_SEC = 0.05;
const DEFAULT_FADE_SEC = 0.6;

/** 例外も拒否も外へ出さず、結果も待たない。 */
function quietly(fn: () => unknown): void {
  try {
    const result = fn();
    if (result instanceof Promise) result.catch(() => {});
  } catch {
    // 音が出なくても遊びは止めない。
  }
}

interface Run {
  readonly gain: GainLike;
  readonly origin: number;
  nextFrom: number;
}

/** BGM の再生係。音の窓口の作り方と時計の道具は外から受け取る。 */
export class BgmPlayer {
  readonly #create: () => CtxLike | null;
  readonly #timers: TimersLike;
  #muted: boolean;
  #hidden = false;
  #ctx: CtxLike | null = null;
  #master: GainLike | null = null;
  #run: Run | null = null;
  #handle: unknown = null;
  #ticking = false;

  constructor(create: () => CtxLike | null, timers: TimersLike, muted: boolean) {
    this.#create = create;
    this.#timers = timers;
    this.#muted = muted;
  }

  /** 「はじめる」を押した同じクリックの中で呼ぶ。resume() の結果は待たない。 */
  unlock(): void {
    if (this.#ctx === null) {
      try {
        const ctx = this.#create();
        if (ctx === null) return;
        const master = ctx.createGain();
        master.gain.setValueAtTime(this.#target(), ctx.currentTime);
        master.connect(ctx.destination);
        this.#ctx = ctx;
        this.#master = master;
      } catch {
        this.#ctx = null;
        this.#master = null;
        return;
      }
    }
    const ctx = this.#ctx;
    if (ctx.state !== "running") quietly(() => ctx.resume());
  }

  #target(): number {
    return this.#muted ? 0 : Math.min(MASTER_GAIN_DEFAULT, MASTER_GAIN_MAX);
  }

  /** 曲の頭から鳴らす。前の run が残っていれば 0 にして切り離す。 */
  startRun(): void {
    const ctx = this.#ctx;
    const master = this.#master;
    if (ctx === null || master === null) return;
    this.#cutRun();
    try {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1, ctx.currentTime);
      gain.connect(master);
      this.#run = { gain, origin: ctx.currentTime, nextFrom: ctx.currentTime };
    } catch {
      this.#run = null;
      return;
    }
    this.#arm();
  }

  /** 秒数かけて無音まで下げる。先読みは止める。 */
  stopRun(fadeSec: number): void {
    const ctx = this.#ctx;
    const run = this.#run;
    this.#disarm();
    this.#run = null;
    if (ctx === null || run === null) return;
    const fade = Number.isFinite(fadeSec) && fadeSec >= 0 ? fadeSec : DEFAULT_FADE_SEC;
    quietly(() => {
      const now = ctx.currentTime;
      run.gain.gain.cancelScheduledValues(now);
      run.gain.gain.setValueAtTime(1, now);
      run.gain.gain.linearRampToValueAtTime(0, now + fade);
    });
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    const ctx = this.#ctx;
    const master = this.#master;
    if (ctx === null || master === null) return;
    quietly(() => {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(this.#target(), now + MUTE_RAMP_SEC);
    });
  }

  /** 裏に回ったら止め、戻ったら続きから動かす。 */
  setHidden(hidden: boolean): void {
    const ctx = this.#ctx;
    if (ctx === null) return;
    if (hidden === this.#hidden) return;
    this.#hidden = hidden;
    if (hidden) {
      this.#disarm();
      quietly(() => ctx.suspend());
    } else {
      quietly(() => ctx.resume());
      this.#arm();
    }
  }

  #cutRun(): void {
    this.#disarm();
    const run = this.#run;
    this.#run = null;
    if (run === null) return;
    quietly(() => {
      run.gain.gain.cancelScheduledValues(0);
      run.gain.gain.setValueAtTime(0, this.#ctx?.currentTime ?? 0);
      run.gain.disconnect();
    });
  }

  /** run があり、裏でないときだけ、先読みを 1 つだけ動かす。 */
  #arm(): void {
    if (this.#ticking || this.#run === null || this.#hidden || this.#ctx === null) return;
    this.#ticking = true;
    this.#handle = this.#timers.set(() => this.#tick(), TICK_MS);
    this.#tick();
  }

  #disarm(): void {
    if (!this.#ticking) return;
    this.#timers.clear(this.#handle);
    this.#handle = null;
    this.#ticking = false;
  }

  #tick(): void {
    const ctx = this.#ctx;
    const run = this.#run;
    if (ctx === null || run === null) return;
    quietly(() => {
      const now = ctx.currentTime;
      const from = Math.max(run.nextFrom, now);
      const to = now + LOOKAHEAD_SEC;
      if (to <= from) return;
      for (const note of notesInWindow(from - run.origin, to - run.origin)) {
        this.#play(
          ctx,
          run,
          run.origin + note.startSec,
          note.durSec,
          note.hz,
          note.wave,
          note.peak,
        );
      }
      run.nextFrom = to;
    });
  }

  #play(
    ctx: CtxLike,
    run: Run,
    start: number,
    dur: number,
    hz: number,
    wave: string,
    peak: number,
  ): void {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(peak, start + ATTACK_SEC);
    env.gain.linearRampToValueAtTime(0, start + dur);
    env.connect(run.gain);
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.value = hz;
    osc.connect(env);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  }
}
