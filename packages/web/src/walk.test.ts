import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { STEP_MS, WALK_SPEED, walkDurationMs, walkPosition } from "./walk";

describe("歩きの時間", () => {
  it("速さは毎秒120ドット。区画0・7・温室の所要時間は距離から決まる", () => {
    expect(WALK_SPEED).toBe(120);
    // 区画0: 横 8 + 上へ 23 = 31 ドット
    expect(walkDurationMs(0)).toBeCloseTo((31 / 120) * 1000, 6);
    // 区画7: 横 232 + 23 = 255 ドット
    expect(walkDurationMs(7)).toBeCloseTo((255 / 120) * 1000, 6);
    // 温室: 横 280 + 23 = 303 ドット
    expect(walkDurationMs(8)).toBeCloseTo((303 / 120) * 1000, 6);
  });

  it("遠い区画ほど長い", () => {
    for (let i = 0; i < 8; i++) {
      expect(walkDurationMs(i + 1)).toBeGreaterThan(walkDurationMs(i));
    }
  });
});

describe("歩きの位置", () => {
  it("出発は列の左端の道の上、着いたら区画の中の立ち位置で止まる", () => {
    const start = walkPosition(3, 0);
    expect(start).toMatchObject({ x: 0, y: 79, arrived: false, onRoad: true });
    const end = walkPosition(3, walkDurationMs(3));
    expect(end).toMatchObject({ x: 104, y: 56, arrived: true, onRoad: false });
    expect(walkPosition(3, walkDurationMs(3) + 5000)).toEqual(end);
  });

  it("着く直前は到着前、ちょうどで到着", () => {
    const d = walkDurationMs(5);
    expect(walkPosition(5, d - 0.001).arrived).toBe(false);
    expect(walkPosition(5, d).arrived).toBe(true);
  });

  it("道を横に進み、区画の入口で上がる。上がり始めたら横は動かない", () => {
    // 区画2(x=72): 横 72 ドット = 600ms
    const mid = walkPosition(2, 300);
    expect(mid.x).toBeCloseTo(36, 6);
    expect(mid.y).toBe(79);
    const climbing = walkPosition(2, 600 + (10 / 120) * 1000);
    expect(climbing.x).toBe(72);
    expect(climbing.y).toBeCloseTo(69, 6);
  });

  it("絵の上端が67以下になったら区画の中(それより下は道の上)", () => {
    const at = (dots: number) => walkPosition(0, ((8 + dots) / 120) * 1000);
    expect(at(11).onRoad).toBe(true); // y = 68
    expect(at(12).onRoad).toBe(false); // y = 67
  });

  it("歩きの2コマは時間で入れ替わる", () => {
    expect(STEP_MS).toBe(150);
    expect(walkPosition(8, 0).frame).toBe(0);
    expect(walkPosition(8, STEP_MS - 1).frame).toBe(0);
    expect(walkPosition(8, STEP_MS).frame).toBe(1);
    expect(walkPosition(8, STEP_MS * 2).frame).toBe(0);
  });

  it("負・NaN は出発の位置、巨大な値は到着の位置", () => {
    expect(walkPosition(4, -50)).toEqual(walkPosition(4, 0));
    expect(walkPosition(4, Number.NaN)).toEqual(walkPosition(4, 0));
    expect(walkPosition(4, Number.POSITIVE_INFINITY).arrived).toBe(true);
    expect(walkPosition(4, 1e300).x).toBe(136);
  });

  it("性質: 経過が増えると、横は増え続け、縦は減り続け、範囲の外に出ない", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 8 }),
        fc.double({ min: 0, max: 5000, noNaN: true }),
        fc.double({ min: 0, max: 5000, noNaN: true }),
        (place, a, b) => {
          const [t1, t2] = a <= b ? [a, b] : [b, a];
          const p1 = walkPosition(place, t1);
          const p2 = walkPosition(place, t2);
          expect(p2.x).toBeGreaterThanOrEqual(p1.x);
          expect(p2.y).toBeLessThanOrEqual(p1.y);
          expect(p1.x).toBeGreaterThanOrEqual(0);
          expect(p1.y).toBeLessThanOrEqual(79);
          expect(p1.y).toBeGreaterThanOrEqual(56);
          if (p1.arrived) expect(p2.arrived).toBe(true);
          if (!p1.onRoad) expect(p2.onRoad).toBe(false);
        },
      ),
    );
  });
});
