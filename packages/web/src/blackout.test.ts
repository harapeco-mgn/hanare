import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { darkness, resultTiming } from "./blackout";

describe("暗転の濃さ", () => {
  it("隣り合いは599msまで0、601msから濃くなり、1799msは0.6未満、1800msで0.6", () => {
    expect(darkness("turned", 0, false)).toBe(0);
    expect(darkness("turned", 599, false)).toBe(0);
    expect(darkness("turned", 600, false)).toBe(0);
    expect(darkness("turned", 601, false)).toBeGreaterThan(0);
    expect(darkness("turned", 1799, false)).toBeLessThan(0.6);
    expect(darkness("turned", 1800, false)).toBeCloseTo(0.6, 12);
    expect(darkness("turned", 99999, false)).toBeCloseTo(0.6, 12);
  });

  it("時間切れと使い切りは0msから始まり、1200msで0.6", () => {
    for (const reason of ["timeout", "exhausted"] as const) {
      expect(darkness(reason, 0, false)).toBe(0);
      expect(darkness(reason, 1, false)).toBeGreaterThan(0);
      expect(darkness(reason, 1199, false)).toBeLessThan(0.6);
      expect(darkness(reason, 1200, false)).toBeCloseTo(0.6, 12);
    }
  });

  it("イーズアウト: 半分の時間で最終の4分の3(0.45)", () => {
    expect(darkness("timeout", 600, false)).toBeCloseTo(0.45, 12);
  });

  it("負・NaNの経過は0", () => {
    expect(darkness("timeout", -5, false)).toBe(0);
    expect(darkness("timeout", Number.NaN, false)).toBe(0);
    expect(darkness("turned", -Infinity, false)).toBe(0);
  });

  it("動きを減らす設定では、途中の値を経ずに0から0.6へ飛ぶ", () => {
    expect(darkness("turned", 600, true)).toBe(0);
    expect(darkness("turned", 601, true)).toBe(0.6);
    expect(darkness("timeout", 0, true)).toBe(0);
    expect(darkness("timeout", 1, true)).toBe(0.6);
  });

  it("経過とともに単調に増え、0〜0.6に収まる", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("turned", "timeout", "exhausted" as const),
        fc.boolean(),
        fc.double({ min: -1000, max: 5000, noNaN: true }),
        fc.double({ min: 0, max: 3000, noNaN: true }),
        (reason, reduced, a, d) => {
          const x = darkness(reason, a, reduced);
          const y = darkness(reason, a + d, reduced);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(0.6 + 1e-12);
          expect(y).toBeGreaterThanOrEqual(x);
        },
      ),
    );
  });
});

describe("結果の出現", () => {
  it("暗転が終わって200ms後に出る(時間切れは1400ms、隣り合いは2000ms)", () => {
    expect(resultTiming("timeout", 1399, false).visible).toBe(false);
    expect(resultTiming("timeout", 1400, false).visible).toBe(true);
    expect(resultTiming("turned", 1999, false).visible).toBe(false);
    expect(resultTiming("turned", 2000, false).visible).toBe(true);
  });

  it("「もう一度」は出現から500ms後に有効", () => {
    expect(resultTiming("timeout", 1899, false).againEnabled).toBe(false);
    expect(resultTiming("timeout", 1900, false).againEnabled).toBe(true);
    expect(resultTiming("turned", 2499, false).againEnabled).toBe(false);
    expect(resultTiming("turned", 2500, false).againEnabled).toBe(true);
  });

  it("動きを減らす設定では暗転と同時に出る", () => {
    expect(resultTiming("turned", 599, true).visible).toBe(false);
    expect(resultTiming("turned", 600, true).visible).toBe(true);
    expect(resultTiming("timeout", 0, true).visible).toBe(true);
    expect(resultTiming("timeout", 499, true).againEnabled).toBe(false);
    expect(resultTiming("timeout", 500, true).againEnabled).toBe(true);
  });

  it("負・NaNは出ていない", () => {
    expect(resultTiming("timeout", Number.NaN, false).visible).toBe(false);
    expect(resultTiming("timeout", -1, false).visible).toBe(false);
  });
});
