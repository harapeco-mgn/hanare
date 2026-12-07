import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { advance, createTimer, remainingRatio, type Timer } from "./timer";

/** 100ミリ秒ずつ、合計 total まで進める。 */
function runFor(timer: Timer, turn: number, total: number): { timer: Timer; fires: number } {
  let t = timer;
  let fires = 0;
  let left = total;
  while (left > 0) {
    const d = Math.min(100, left);
    const r = advance(t, turn, false, d);
    t = r.timer;
    if (r.timeout) fires++;
    left -= d;
  }
  return { timer: t, fires };
}

describe("制限時間", () => {
  it("ターン0では5999ミリ秒は未発、6000ミリ秒ちょうどで1回だけ合図", () => {
    const a = runFor(createTimer(0), 0, 5999);
    expect(a.fires).toBe(0);
    const b = advance(a.timer, 0, false, 1);
    expect(b.timeout).toBe(true);
    const c = advance(b.timer, 0, false, 100);
    expect(c.timeout).toBe(false);
  });

  it("ターン10では5400ミリ秒、ターン100では2500ミリ秒が制限", () => {
    expect(runFor(createTimer(10), 10, 5399).fires).toBe(0);
    expect(runFor(createTimer(10), 10, 5400).fires).toBe(1);
    expect(runFor(createTimer(100), 100, 2499).fires).toBe(0);
    expect(runFor(createTimer(100), 100, 2500).fires).toBe(1);
  });

  it("1回の更新で進めるのは100ミリ秒まで(隠れていたタブが戻っても時間切れにならない)", () => {
    const r = advance(createTimer(0), 0, false, 60000);
    expect(r.timeout).toBe(false);
    expect(r.timer.elapsedMs).toBe(100);
  });

  it("負の値と数でない値は進めない", () => {
    for (const d of [-50, NaN, Infinity, -Infinity]) {
      const r = advance(createTimer(0), 0, false, d);
      expect(r.timer.elapsedMs).toBe(0);
      expect(r.timeout).toBe(false);
    }
  });

  it("終了後は合図を出さず、時間も進めない", () => {
    const near = runFor(createTimer(0), 0, 5900).timer;
    const r = advance(near, 0, true, 100);
    expect(r.timeout).toBe(false);
    expect(r.timer).toBe(near);
  });

  it("ターンが進んだら計り直す。残りの割合は1に戻る", () => {
    const mid = runFor(createTimer(0), 0, 3000).timer;
    expect(remainingRatio(mid)).toBeCloseTo(0.5, 5);
    const r = advance(mid, 1, false, 100);
    expect(r.timeout).toBe(false);
    expect(r.timer.turn).toBe(1);
    expect(r.timer.elapsedMs).toBe(0);
    expect(remainingRatio(r.timer)).toBe(1);
  });

  it("残りの割合は、開始で1、半分で0.5、時間切れで0", () => {
    expect(remainingRatio(createTimer(0))).toBe(1);
    expect(remainingRatio({ turn: 0, elapsedMs: 1500, fired: false })).toBe(0.75);
    expect(remainingRatio({ turn: 0, elapsedMs: 6000, fired: true })).toBe(0);
    expect(remainingRatio({ turn: 0, elapsedMs: 9000, fired: true })).toBe(0);
  });

  it("性質:どんな途中経過でも、ターンが変われば計り直し、割合は0〜1", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 8000 }),
        fc.integer({ min: -100, max: 500 }),
        (turn, other, elapsed, delta) => {
          fc.pre(turn !== other);
          const timer: Timer = { turn, elapsedMs: elapsed, fired: elapsed >= 6000 };
          const r = advance(timer, other, false, delta);
          expect(r.timeout).toBe(false);
          expect(r.timer).toEqual({ turn: other, elapsedMs: 0, fired: false });
          const ratio = remainingRatio(timer);
          expect(ratio).toBeGreaterThanOrEqual(0);
          expect(ratio).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it("性質:合図は、同じターンの間に高々1回", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -10, max: 300 }), { maxLength: 200 }), (deltas) => {
        let t = createTimer(0);
        let fires = 0;
        for (const d of deltas) {
          const r = advance(t, 0, false, d);
          t = r.timer;
          if (r.timeout) fires++;
        }
        expect(fires).toBeLessThanOrEqual(1);
      }),
    );
  });
});
