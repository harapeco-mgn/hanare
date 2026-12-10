import { describe, expect, it } from "vitest";
import { LOOP_SEC } from "./bgm";
import { BgmPlayer, type CtxLike, type ParamLike } from "./bgmPlayer";

interface Call {
  kind: string;
  value?: number;
  time?: number;
}

class FakeParam implements ParamLike {
  calls: Call[] = [];
  #value = 0;
  readonly #now: () => number;
  constructor(now: () => number = () => 0) {
    this.#now = now;
  }
  get value(): number {
    return this.#value;
  }
  /** Web Audio の仕様どおり、代入は setValueAtTime(値, 現在時刻) と同じ自動化イベントになる。 */
  set value(v: number) {
    this.#value = v;
    this.calls.push({ kind: "set", value: v, time: this.#now() });
  }
  setValueAtTime(value: number, time: number): void {
    this.#value = value;
    this.calls.push({ kind: "set", value, time });
  }
  linearRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ kind: "linear", value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ kind: "exp", value, time });
  }
  setTargetAtTime(value: number, time: number): void {
    this.calls.push({ kind: "target", value, time });
  }
  cancelScheduledValues(time: number): void {
    this.calls.push({ kind: "cancel", time });
  }
}

class FakeNode {
  disconnected = false;
  connect(): void {}
  disconnect(): void {
    this.disconnected = true;
  }
}
class FakeGain extends FakeNode {
  gain: FakeParam;
  constructor(now: () => number = () => 0) {
    super();
    this.gain = new FakeParam(now);
  }
}
class FakeOsc extends FakeNode {
  type = "";
  frequency = new FakeParam();
  started: number | null = null;
  stopped: number | null = null;
  start(t: number): void {
    this.started = t;
  }
  stop(t: number): void {
    this.stopped = t;
  }
}

class FakeCtx {
  currentTime = 0;
  state = "suspended";
  destination = {};
  gains: FakeGain[] = [];
  oscs: FakeOsc[] = [];
  resumes = 0;
  suspends = 0;
  forbidden: string[] = [];
  resumeImpl: () => Promise<void> = () => {
    this.state = "running";
    return Promise.resolve();
  };
  resume(): Promise<void> {
    this.resumes++;
    return this.resumeImpl();
  }
  suspend(): Promise<void> {
    this.suspends++;
    this.state = "suspended";
    return Promise.resolve();
  }
  createGain(): FakeGain {
    const g = new FakeGain(() => this.currentTime);
    this.gains.push(g);
    return g;
  }
  createOscillator(): FakeOsc {
    const o = new FakeOsc();
    this.oscs.push(o);
    return o;
  }
  createBufferSource(): never {
    this.forbidden.push("buffer");
    throw new Error("使わない");
  }
  createBiquadFilter(): never {
    this.forbidden.push("filter");
    throw new Error("使わない");
  }
}

class FakeTimers {
  active = new Map<number, () => void>();
  next = 1;
  everStarted = 0;
  set = (fn: () => void, ms: number): number => {
    expect(ms).toBe(50);
    const id = this.next++;
    this.everStarted++;
    this.active.set(id, fn);
    return id;
  };
  clear = (id: unknown): void => {
    this.active.delete(id as number);
  };
  fire(): void {
    for (const fn of [...this.active.values()]) fn();
  }
}

function setup(ctx: FakeCtx | null = new FakeCtx(), muted = false) {
  const timers = new FakeTimers();
  const player = new BgmPlayer(() => ctx as unknown as CtxLike | null, timers, muted);
  return { ctx, timers, player };
}

describe("AudioContext が無い・壊れている環境", () => {
  it("窓口が null でも、どのメソッドも落ちない", () => {
    const { player, timers } = setup(null);
    expect(() => {
      player.unlock();
      player.startRun();
      player.setMuted(true);
      player.setHidden(true);
      player.setHidden(false);
      player.stopRun(0.6);
    }).not.toThrow();
    expect(timers.active.size).toBe(0);
  });

  it("生成が例外でも落ちず、何も起きない", () => {
    const timers = new FakeTimers();
    const player = new BgmPlayer(
      () => {
        throw new Error("x");
      },
      timers,
      false,
    );
    expect(() => {
      player.unlock();
      player.startRun();
      player.stopRun(0.15);
      player.setHidden(true);
    }).not.toThrow();
    expect(timers.active.size).toBe(0);
  });

  it("resume() が拒否・同期の例外・永久に未解決・suspended のままでも、同期的に戻る", () => {
    const impls: (() => Promise<void>)[] = [
      () => Promise.reject(new Error("x")),
      () => {
        throw new Error("sync");
      },
      () => new Promise<void>(() => {}),
      () => Promise.resolve(),
    ];
    for (const impl of impls) {
      const { ctx, player, timers } = setup();
      ctx!.resumeImpl = impl;
      expect(() => {
        player.unlock();
        player.startRun();
        player.setHidden(true);
        player.setHidden(false);
        player.setMuted(true);
        player.stopRun(0.6);
      }).not.toThrow();
      expect(timers.active.size).toBe(0);
    }
  });

  it("suspend() が例外・拒否でも落ちない", () => {
    const { ctx, player } = setup();
    ctx!.suspend = () => {
      throw new Error("x");
    };
    player.unlock();
    player.startRun();
    expect(() => player.setHidden(true)).not.toThrow();
    ctx!.suspend = () => Promise.reject(new Error("x"));
    expect(() => player.setHidden(false)).not.toThrow();
    expect(() => player.setHidden(true)).not.toThrow();
  });

  it("ゲームを遅らせない: resume() が永久に解決しなくても unlock() は即座に戻る", () => {
    const { ctx, player } = setup();
    ctx!.resumeImpl = () => new Promise<void>(() => {});
    const result = player.unlock() as unknown;
    expect(result).toBeUndefined();
    expect(ctx!.resumes).toBe(1);
  });

  it("unlock() は 1 つの AudioContext を使い回す", () => {
    let made = 0;
    const ctx = new FakeCtx();
    const player = new BgmPlayer(
      () => {
        made++;
        return ctx as unknown as CtxLike;
      },
      new FakeTimers(),
      false,
    );
    player.unlock();
    player.unlock();
    player.startRun();
    player.startRun();
    expect(made).toBe(1);
  });
});

describe("再生の重なり", () => {
  it("startRun() を続けて 2 回呼んでも、先読みタイマーは常に 1 つで、前の run は 0 にして切り離す", () => {
    const { ctx, player, timers } = setup();
    player.unlock();
    player.startRun();
    expect(timers.active.size).toBe(1);
    const firstRun = ctx!.gains[1]!;
    player.startRun();
    expect(timers.active.size).toBe(1);
    expect(firstRun.disconnected).toBe(true);
    expect(firstRun.gain.calls.some((c) => c.kind === "set" && c.value === 0)).toBe(true);
  });

  it("startRun → stopRun → startRun(もう一度)でも 1 つ", () => {
    const { player, timers } = setup();
    player.unlock();
    player.startRun();
    player.stopRun(0.6);
    expect(timers.active.size).toBe(0);
    player.startRun();
    expect(timers.active.size).toBe(1);
    player.startRun();
    player.stopRun(0.15);
    player.stopRun(0.15);
    expect(timers.active.size).toBe(0);
  });

  it("unlock() の前の startRun() は何も鳴らさない", () => {
    const { timers, player } = setup();
    player.startRun();
    expect(timers.active.size).toBe(0);
  });
});

describe("予約", () => {
  it("予約される音は常に [now, now + 0.25) で、二重に予約されない", () => {
    const { ctx, player, timers } = setup();
    ctx!.currentTime = 10;
    player.unlock();
    player.startRun();
    const seen: string[] = [];
    const starts: number[] = [];
    let counted = 0;
    for (let i = 0; i < 400; i++) {
      const now = ctx!.currentTime;
      timers.fire();
      for (const o of ctx!.oscs.slice(counted)) {
        expect(o.started!).toBeGreaterThanOrEqual(now - 1e-9);
        expect(o.started!).toBeLessThan(now + 0.25 + 1e-9);
        seen.push(`${o.started!.toFixed(6)}:${o.frequency.value}`);
        starts.push(o.started!);
      }
      counted = ctx!.oscs.length;
      ctx!.currentTime += 0.05;
    }
    // 20 秒分(約 1.6 周)。重複は無く、1 周分の音の数より多く予約されている
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThan(20);
    expect(starts[0]).toBeCloseTo(10, 9);
  });

  it("時計が大きく進んでも(裏から戻った直後)、過去の音をまとめて鳴らさない", () => {
    const { ctx, player, timers } = setup();
    player.unlock();
    player.startRun();
    timers.fire();
    const before = ctx!.oscs.length;
    ctx!.currentTime += 100;
    timers.fire();
    for (const o of ctx!.oscs.slice(before)) expect(o.started!).toBeGreaterThanOrEqual(100 - 1e-9);
    expect(ctx!.oscs.length - before).toBeLessThanOrEqual(4);
  });

  it("音色は sine と triangle だけ。周波数は動かさず、バッファとフィルターは使わない", () => {
    const { ctx, player, timers } = setup();
    player.unlock();
    player.startRun();
    for (let i = 0; i < 300; i++) {
      timers.fire();
      ctx!.currentTime += 0.05;
    }
    expect(ctx!.oscs.length).toBeGreaterThan(10);
    for (const o of ctx!.oscs) {
      expect(["sine", "triangle"]).toContain(o.type);
      // 代入(= 初期値の設定 1 回)だけで、ramp や目標への移動は無い。
      expect(o.frequency.calls.map((c) => c.kind)).toEqual(["set"]);
      expect(o.frequency.value).toBeGreaterThan(50);
      expect(o.stopped!).toBeGreaterThan(o.started!);
    }
    expect(ctx!.forbidden).toEqual([]);
  });

  it("1 つの音の包絡は、20ms の直線で立ち上がり、音の終わりまでに 0", () => {
    const { ctx, player, timers } = setup();
    player.unlock();
    player.startRun();
    timers.fire();
    const note = ctx!.gains[2]!;
    const calls = note.gain.calls;
    expect(calls[0]).toMatchObject({ kind: "set", value: 0 });
    expect(calls[1]).toMatchObject({ kind: "linear" });
    expect(calls[1]!.time! - calls[0]!.time!).toBeCloseTo(0.02, 9);
    expect(calls[1]!.value!).toBeLessThanOrEqual(0.5);
    const last = calls[calls.length - 1]!;
    expect(last).toMatchObject({ kind: "linear", value: 0 });
    expect(last.time!).toBeGreaterThan(calls[1]!.time!);
    expect(calls.some((c) => c.kind === "exp" || c.kind === "target")).toBe(false);
  });

  it("曲は周回する(2 周目の最初の音は、ちょうどループ秒数後)", () => {
    const { ctx, player, timers } = setup();
    ctx!.currentTime = 5;
    player.unlock();
    player.startRun();
    for (let i = 0; i < 300; i++) {
      timers.fire();
      ctx!.currentTime += 0.05;
    }
    const firstNotes = ctx!.oscs.filter((o) => Math.abs(o.frequency.value - 329.6276) < 0.01);
    expect(firstNotes.length).toBeGreaterThanOrEqual(2);
    expect(firstNotes[0]!.started!).toBeCloseTo(5, 9);
    expect(firstNotes.some((o) => Math.abs(o.started! - (5 + LOOP_SEC)) < 1e-6)).toBe(true);
  });
});

describe("親ゲインとミュート", () => {
  it("親ゲインの値は 0.2 を超えない。既定 0.12、ミュートで 0", () => {
    const { ctx, player } = setup();
    player.unlock();
    const master = ctx!.gains[0]!;
    expect(master.gain.value).toBe(0.12);
    player.setMuted(true);
    player.setMuted(false);
    const targets = master.gain.calls.filter((c) => c.value !== undefined).map((c) => c.value!);
    expect(targets.length).toBeGreaterThan(0);
    for (const v of targets) expect(v).toBeLessThanOrEqual(0.2);
    expect(master.gain.value).toBeLessThanOrEqual(0.2);
    expect(targets).toContain(0);
    expect(targets).toContain(0.12);
  });

  it("ミュート中に unlock() すると、最初から 0", () => {
    const { ctx, player } = setup(new FakeCtx(), true);
    player.unlock();
    expect(ctx!.gains[0]!.gain.value).toBe(0);
  });

  it("切り替えは 50ms の直線で、周波数や run には触れない", () => {
    const { ctx, player } = setup();
    ctx!.currentTime = 3;
    player.unlock();
    player.setMuted(true);
    const calls = ctx!.gains[0]!.gain.calls;
    const ramp = calls.find((c) => c.kind === "linear")!;
    expect(ramp.value).toBe(0);
    expect(ramp.time!).toBeCloseTo(3.05, 9);
    expect(calls.some((c) => c.kind === "exp")).toBe(false);
  });

  it("切り替えの列は「現在値 → 目標への ramp」で終わる(値の代入で ramp を平らにしない)", () => {
    const { ctx, player } = setup();
    ctx!.currentTime = 3;
    player.unlock();
    ctx!.currentTime = 4;
    player.setMuted(true);
    const calls = ctx!.gains[0]!.gain.calls;
    const tail = calls.slice(calls.map((c) => c.kind).lastIndexOf("cancel") + 1);
    expect(tail).toEqual([
      { kind: "set", value: 0.12, time: 4 },
      { kind: "linear", value: 0, time: 4.05 },
    ]);
    ctx!.currentTime = 5;
    player.setMuted(false);
    const tail2 = calls.slice(calls.map((c) => c.kind).lastIndexOf("cancel") + 1);
    expect(tail2.map((c) => c.kind)).toEqual(["set", "linear"]);
    expect(tail2[0]!.time).toBe(5);
    expect(tail2[1]).toEqual({ kind: "linear", value: 0.12, time: 5.05 });
  });

  it("鳴らし始める前に setMuted() しても落ちず、あとの unlock() に反映される", () => {
    const { ctx, player } = setup();
    player.setMuted(true);
    player.unlock();
    expect(ctx!.gains[0]!.gain.value).toBe(0);
  });
});

describe("終わり", () => {
  it("run のゲインが渡した秒数で 0 になる(振り向き 0.15、それ以外 0.6)", () => {
    for (const sec of [0.15, 0.6]) {
      const { ctx, player } = setup();
      ctx!.currentTime = 2;
      player.unlock();
      player.startRun();
      const run = ctx!.gains[1]!;
      ctx!.currentTime = 4;
      player.stopRun(sec);
      const ramp = run.gain.calls.filter((c) => c.kind === "linear").pop()!;
      expect(ramp.value).toBe(0);
      expect(ramp.time!).toBeCloseTo(4 + sec, 9);
    }
  });

  it("不正な秒数(負・非有限)でも落ちず、0 秒以上で 0 にする", () => {
    for (const sec of [-1, NaN, Infinity]) {
      const { ctx, player } = setup();
      player.unlock();
      player.startRun();
      expect(() => player.stopRun(sec)).not.toThrow();
      const ramp = ctx!.gains[1]!.gain.calls.filter((c) => c.kind === "linear").pop()!;
      expect(ramp.value).toBe(0);
      expect(ramp.time!).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(ramp.time!)).toBe(true);
    }
  });

  it("run が無いときの stopRun() は何もしない", () => {
    const { ctx, player } = setup();
    player.unlock();
    const gains = ctx!.gains.length;
    expect(() => player.stopRun(0.6)).not.toThrow();
    expect(ctx!.gains.length).toBe(gains);
  });
});

describe("タブが裏に回ったとき", () => {
  it("裏で suspend() して先読みを止め、戻ると resume() して 1 つだけ動かす", () => {
    const { ctx, player, timers } = setup();
    player.unlock();
    player.startRun();
    const resumed = ctx!.resumes;
    player.setHidden(true);
    expect(ctx!.suspends).toBe(1);
    expect(timers.active.size).toBe(0);
    player.setHidden(true);
    expect(timers.active.size).toBe(0);
    player.setHidden(false);
    expect(ctx!.resumes).toBe(resumed + 1);
    expect(timers.active.size).toBe(1);
    player.setHidden(false);
    expect(timers.active.size).toBe(1);
  });

  it("AudioContext がまだ無いときは何もしない", () => {
    const { ctx, player, timers } = setup();
    player.setHidden(true);
    player.setHidden(false);
    expect(ctx!.suspends).toBe(0);
    expect(ctx!.resumes).toBe(0);
    expect(timers.active.size).toBe(0);
  });

  it("終わったあとに戻っても、先読みは動かさない", () => {
    const { player, timers } = setup();
    player.unlock();
    player.startRun();
    player.stopRun(0.6);
    player.setHidden(true);
    player.setHidden(false);
    expect(timers.active.size).toBe(0);
  });

  it("裏にいる間の startRun() は、戻るまで先読みを始めない", () => {
    const { player, timers } = setup();
    player.unlock();
    player.setHidden(true);
    player.startRun();
    expect(timers.active.size).toBe(0);
    player.setHidden(false);
    expect(timers.active.size).toBe(1);
  });
});
