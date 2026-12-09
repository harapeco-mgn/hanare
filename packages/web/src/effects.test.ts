import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DOT_COUNT,
  HITSTOP_MS,
  SHRUG_MS,
  TURN_LEAD_MS,
  bubbleDots,
  isHitStop,
  poseAt,
  pressOffset,
} from "./effects";

describe("ヒットストップ", () => {
  it("着いた瞬間から150msだけ止まる(境界の前後)", () => {
    expect(HITSTOP_MS).toBe(150);
    expect(isHitStop(-1)).toBe(false);
    expect(isHitStop(0)).toBe(true);
    expect(isHitStop(149.9)).toBe(true);
    expect(isHitStop(150)).toBe(false);
  });

  it("NaN は止まっていない", () => {
    expect(isHitStop(Number.NaN)).toBe(false);
  });

  it("性質: 止まっているのは0以上150未満だけ", () => {
    fc.assert(
      fc.property(fc.double({ min: -1000, max: 1000, noNaN: true }), (t) => {
        expect(isHitStop(t)).toBe(t >= 0 && t < 150);
      }),
    );
  });
});

describe("ぎくっと振り向き", () => {
  it("着く前と止まっている間は横向き、150〜250msは肩をすくめ、それ以後は正面", () => {
    expect(SHRUG_MS).toBe(100);
    expect(TURN_LEAD_MS).toBe(250);
    expect(poseAt(-500)).toBe("side");
    expect(poseAt(149.9)).toBe("side");
    expect(poseAt(150)).toBe("shrug");
    expect(poseAt(249.9)).toBe("shrug");
    expect(poseAt(250)).toBe("front");
    expect(poseAt(1e9)).toBe("front");
    expect(poseAt(Number.NaN)).toBe("side");
  });

  it("性質: 姿勢は 横向き → 肩をすくめる → 正面 の順にしか進まない", () => {
    const order = { side: 0, shrug: 1, front: 2 };
    fc.assert(
      fc.property(
        fc.double({ min: -500, max: 2000, noNaN: true }),
        fc.double({ min: 0, max: 500, noNaN: true }),
        (t, d) => {
          expect(order[poseAt(t + d)]).toBeGreaterThanOrEqual(order[poseAt(t)]);
        },
      ),
    );
  });
});

describe("吹き出しのポップ", () => {
  it("点は80msおきに1つずつ出て、出た瞬間は大きく、80ms後に元の大きさ", () => {
    expect(DOT_COUNT).toBe(3);
    expect(bubbleDots(-1, false)).toEqual({ dots: 0, scale: 1 });
    expect(bubbleDots(0, false)).toEqual({ dots: 1, scale: 1.5 });
    expect(bubbleDots(79, false).dots).toBe(1);
    expect(bubbleDots(80, false)).toEqual({ dots: 2, scale: 1.5 });
    expect(bubbleDots(160, false)).toEqual({ dots: 3, scale: 1.5 });
    expect(bubbleDots(159.9, false).dots).toBe(2);
    expect(bubbleDots(240, false)).toEqual({ dots: 3, scale: 1 });
    expect(bubbleDots(10000, false)).toEqual({ dots: 3, scale: 1 });
  });

  it("途中は大きさが戻っていく", () => {
    expect(bubbleDots(40, false).scale).toBeCloseTo(1.25, 6);
  });

  it("動きを減らす設定では、3つを一度に出し、大きさは変えない", () => {
    expect(bubbleDots(0, true)).toEqual({ dots: 3, scale: 1 });
    expect(bubbleDots(50, true)).toEqual({ dots: 3, scale: 1 });
    expect(bubbleDots(-1, true)).toEqual({ dots: 0, scale: 1 });
  });

  it("性質: 点の数は単調で0〜3、大きさは1〜1.5", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -100, max: 1000, noNaN: true }),
        fc.double({ min: 0, max: 300, noNaN: true }),
        fc.boolean(),
        (t, d, reduced) => {
          const a = bubbleDots(t, reduced);
          const b = bubbleDots(t + d, reduced);
          expect(b.dots).toBeGreaterThanOrEqual(a.dots);
          for (const x of [a, b]) {
            expect(x.dots).toBeGreaterThanOrEqual(0);
            expect(x.dots).toBeLessThanOrEqual(3);
            expect(x.scale).toBeGreaterThanOrEqual(1);
            expect(x.scale).toBeLessThanOrEqual(1.5);
          }
        },
      ),
    );
  });
});

describe("押した手応え", () => {
  it("押せたら1ドット沈み、80msで戻る", () => {
    expect(pressOffset("sink", 0, false)).toEqual({ dx: 0, dy: 1 });
    expect(pressOffset("sink", 79.9, false)).toEqual({ dx: 0, dy: 1 });
    expect(pressOffset("sink", 80, false)).toEqual({ dx: 0, dy: 0 });
    expect(pressOffset("sink", -5, false)).toEqual({ dx: 0, dy: 0 });
  });

  it("押せなかったら1ドットだけ左右に震え、120msで止まる", () => {
    expect(pressOffset("shake", 0, false)).toEqual({ dx: 1, dy: 0 });
    expect(pressOffset("shake", 30, false)).toEqual({ dx: -1, dy: 0 });
    expect(pressOffset("shake", 60, false)).toEqual({ dx: 1, dy: 0 });
    expect(pressOffset("shake", 90, false)).toEqual({ dx: -1, dy: 0 });
    expect(pressOffset("shake", 120, false)).toEqual({ dx: 0, dy: 0 });
  });

  it("動きを減らす設定では、沈みも震えも出ない", () => {
    expect(pressOffset("sink", 0, true)).toEqual({ dx: 0, dy: 0 });
    expect(pressOffset("shake", 0, true)).toEqual({ dx: 0, dy: 0 });
  });

  it("NaN は出ない", () => {
    expect(pressOffset("sink", Number.NaN, false)).toEqual({ dx: 0, dy: 0 });
  });

  it("性質: ずれは常に -1〜1 ドットの範囲で、沈みは下向きだけ", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("sink", "shake" as const),
        fc.double({ min: -100, max: 500, noNaN: true }),
        fc.boolean(),
        (kind, t, reduced) => {
          const o = pressOffset(kind, t, reduced);
          expect(Math.abs(o.dx)).toBeLessThanOrEqual(1);
          expect(Math.abs(o.dy)).toBeLessThanOrEqual(1);
          if (kind === "sink") {
            expect(o.dx).toBe(0);
            expect(o.dy).toBeGreaterThanOrEqual(0);
          } else expect(o.dy).toBe(0);
        },
      ),
    );
  });
});
