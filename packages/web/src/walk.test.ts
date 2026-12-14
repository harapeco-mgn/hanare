import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  STEP_MS,
  WALK_SPEED,
  exitDurationMs,
  exitPosition,
  walkDurationMs,
  walkPosition,
} from "./walk";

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

// 帰り道の距離は、数字で独立に書き下す(区画 i の左端は 8+32i、温室は 280)。
// 区画の立ち位置の上端は 56、帰り道の上端は 88、画面の右端は 320。
const slotX = (place: number): number => (place === 8 ? 280 : 8 + 32 * place);
const exitDots = (place: number): number => 88 - 56 + (320 - slotX(place));

describe("帰り道の時間", () => {
  it("下りる距離と右へ歩く距離の合計を、歩きと同じ速さで進む", () => {
    expect(exitDurationMs(0)).toBeCloseTo((344 / 120) * 1000, 6);
    expect(exitDurationMs(7)).toBeCloseTo(1000, 6);
    expect(exitDurationMs(8)).toBeCloseTo(600, 6);
    for (let i = 0; i <= 8; i++)
      expect(exitDurationMs(i)).toBeCloseTo((exitDots(i) / 120) * 1000, 6);
  });

  it("左の区画ほど長く、温室がいちばん短い", () => {
    for (let i = 0; i < 7; i++) expect(exitDurationMs(i)).toBeGreaterThan(exitDurationMs(i + 1));
    for (let i = 0; i < 8; i++) expect(exitDurationMs(8)).toBeLessThan(exitDurationMs(i));
  });
});

describe("帰り道の位置", () => {
  it("出発は区画の立ち位置。道に出るまで x は動かず、道に出てからは y が動かない", () => {
    expect(exitPosition(2, 0)).toMatchObject({ x: 72, y: 56, done: false, frame: 0 });
    // 下りる 32 ドット = 266.67ms
    const down = exitPosition(2, 100);
    expect(down.x).toBe(72);
    expect(down.y).toBeCloseTo(56 + 12, 6);
    const road = exitPosition(2, (32 / 120) * 1000 + 300);
    expect(road.y).toBe(88);
    expect(road.x).toBeCloseTo(72 + 36, 6);
  });

  it("終端で x は画面の右端。そのあとは動かない", () => {
    for (let i = 0; i <= 8; i++) {
      const end = exitPosition(i, exitDurationMs(i));
      expect(end).toMatchObject({ x: 320, y: 88, done: true });
      expect(exitPosition(i, exitDurationMs(i) + 9999)).toEqual(end);
      expect(exitPosition(i, exitDurationMs(i) - 0.01).done).toBe(false);
    }
  });

  it("負・NaN は出発の位置、無限大は終端で止まる", () => {
    expect(exitPosition(4, -50)).toEqual(exitPosition(4, 0));
    expect(exitPosition(4, Number.NaN)).toEqual(exitPosition(4, 0));
    expect(exitPosition(4, Number.POSITIVE_INFINITY)).toMatchObject({ x: 320, y: 88, done: true });
  });

  it("脚の2コマは STEP_MS ごとに入れ替わる", () => {
    expect(exitPosition(8, 0).frame).toBe(0);
    expect(exitPosition(8, STEP_MS - 1).frame).toBe(0);
    expect(exitPosition(8, STEP_MS).frame).toBe(1);
    expect(exitPosition(8, STEP_MS * 2).frame).toBe(0);
  });

  it("性質: 経過が増えても x・y は後戻りせず、終端に達してから動かない", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 8 }),
        fc.double({ min: 0, max: 4000, noNaN: true }),
        fc.double({ min: 0, max: 4000, noNaN: true }),
        (place, a, b) => {
          const [t1, t2] = a <= b ? [a, b] : [b, a];
          const p1 = exitPosition(place, t1);
          const p2 = exitPosition(place, t2);
          expect(p2.x).toBeGreaterThanOrEqual(p1.x);
          expect(p2.y).toBeGreaterThanOrEqual(p1.y);
          expect(p1.y).toBeLessThanOrEqual(88);
          expect(p1.x).toBeLessThanOrEqual(320);
          if (p1.done) expect(p2).toMatchObject({ x: p1.x, y: p1.y, done: true });
        },
      ),
      { numRuns: 100 },
    );
  }, 2000);
});
