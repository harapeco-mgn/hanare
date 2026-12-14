import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  EXIT_Y,
  PERSON_DY,
  PERSON_FOOT,
  ROAD_TOP,
  SCENE_H,
  SLOT_ENTER_Y,
  START_X,
  WALK_Y,
  boxOf,
  flowerOf,
  groundColor,
  hitSlot,
  scaleFor,
} from "./layout";

const CENTERS = [24, 56, 88, 120, 152, 184, 216, 248, 296];

describe("配置", () => {
  it("区画0〜7は同じ高さの横1列で、辺が接している", () => {
    for (let i = 0; i < 7; i++) {
      const a = boxOf(i);
      const b = boxOf(i + 1);
      expect(a.x + a.w).toBe(b.x);
      expect(a.y).toBe(b.y);
      expect(a.h).toBe(b.h);
      expect(a.w).toBe(32);
    }
  });

  it("温室は区画7と辺が接せず、右端に離れて、同じ高さに置く", () => {
    const seven = boxOf(7);
    const house = boxOf(8);
    expect(house.x).toBeGreaterThan(seven.x + seven.w);
    expect(house.x - (seven.x + seven.w)).toBe(16);
    expect(house.y).toBe(seven.y);
  });

  it("元の絵は横320ドット以内に収まる", () => {
    for (let i = 0; i <= 8; i++) {
      const b = boxOf(i);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(320);
    }
  });

  it("各区画の中心の座標は、自分の区画を返す", () => {
    CENTERS.forEach((x, i) => {
      for (const y of [48, 60, 72, 95.9]) expect(hitSlot(x, y)).toBe(i);
    });
  });

  it("縦は区画いっぱいが押す範囲で、その外は押していない", () => {
    expect(hitSlot(24, 47.9)).toBeNull();
    expect(hitSlot(24, 48)).toBe(0);
    expect(hitSlot(24, 95.9)).toBe(0);
    expect(hitSlot(24, 96)).toBeNull();
    expect(hitSlot(24, 0)).toBeNull();
  });

  it("横は左端と温室の右端の外が押していない。つなぎ目は最寄りの中心", () => {
    expect(hitSlot(7.9, 70)).toBeNull();
    expect(hitSlot(8, 70)).toBe(0);
    expect(hitSlot(311.9, 70)).toBe(8);
    expect(hitSlot(312, 70)).toBeNull();
    expect(hitSlot(263.9, 70)).toBe(7);
    expect(hitSlot(271.9, 70)).toBe(7);
    expect(hitSlot(272.1, 70)).toBe(8);
    expect(hitSlot(40, 70)).toBe(1); // 区画0と1の境(同じ距離なら右の区画。辺と同じ扱い)
    expect(hitSlot(39.9, 70)).toBe(0);
  });

  it("数でない座標は押していない", () => {
    expect(hitSlot(NaN, 70)).toBeNull();
    expect(hitSlot(24, Infinity)).toBeNull();
  });

  it("性質:押した区画は、領域内なら最寄りの中心、領域外なら null", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -20, max: 340, noNaN: true }),
        fc.double({ min: -20, max: 130, noNaN: true }),
        (x, y) => {
          const inside = x >= 8 && x < 312 && y >= 48 && y < 96;
          const got = hitSlot(x, y);
          if (!inside) {
            expect(got).toBeNull();
            return;
          }
          const dist = CENTERS.map((c) => Math.abs(x - c));
          const min = Math.min(...dist);
          expect(got).not.toBeNull();
          expect(dist[got as number]).toBe(min);
        },
      ),
      { numRuns: 2000 },
    );
  });

  it("花は左からチューリップ、たんぽぽ、コスモス、ひまわりの繰り返し", () => {
    const expected = [
      "tulip",
      "dandelion",
      "cosmos",
      "sunflower",
      "tulip",
      "dandelion",
      "cosmos",
      "sunflower",
      "tulip",
    ];
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(flowerOf)).toEqual(expected);
  });

  it("地面の色は番号だけで決まり、区画ごとに決まった値を返す", () => {
    expect([0, 1, 2, 3].map(groundColor)).toEqual(["#9cca74", "#8fc06a", "#9cca74", "#8fc06a"]);
  });
});

describe("道", () => {
  it("区画の手前に道があり、元の絵の高さは120ドット", () => {
    expect(SCENE_H).toBe(120);
    expect(ROAD_TOP).toBe(96);
    expect(ROAD_TOP).toBe(boxOf(0).y + boxOf(0).h);
  });

  it("歩き出しは列の左端の道の上、入口は区画の中の立ち位置", () => {
    expect(START_X).toBe(0);
    expect(WALK_Y).toBe(79);
    expect(PERSON_DY).toBe(8);
    expect(SLOT_ENTER_Y).toBe(67);
    expect(WALK_Y + 29).toBeGreaterThanOrEqual(ROAD_TOP);
    expect(WALK_Y + 29).toBeLessThan(SCENE_H);
  });

  it("道の領域を押しても区画は返らない", () => {
    for (const x of [8, 24, 120, 250, 296]) {
      for (const y of [96, 100, 110, 119.9]) expect(hitSlot(x, y)).toBeNull();
    }
  });
});

describe("倍率", () => {
  it("PC(1280×720)は3倍、スマホ縦(360×640)は2倍", () => {
    expect(scaleFor(1280, 720)).toBe(3);
    expect(scaleFor(360, 640)).toBe(2);
  });

  it("道を足した高さで1画面に収まる最大の倍率(高さ800なら3倍、864なら4倍)", () => {
    expect(scaleFor(1600, 800)).toBe(3);
    expect(scaleFor(1600, 864)).toBe(4);
    expect(scaleFor(1600, 863)).toBe(3);
  });

  it("性質:常に2以上の整数で、区画の中心間は64 CSS ピクセル以上", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 4000 }),
        fc.integer({ min: 200, max: 2400 }),
        (w, h) => {
          const k = scaleFor(w, h);
          expect(Number.isInteger(k)).toBe(true);
          expect(k).toBeGreaterThanOrEqual(2);
          expect((CENTERS[1] as number) * k - (CENTERS[0] as number) * k).toBeGreaterThanOrEqual(
            64,
          );
          // 横幅1280・縦720以上では、絵の全体が画面に収まる
          if (w >= 1280 && h >= 720) expect(320 * k).toBeLessThanOrEqual(w);
        },
      ),
    );
  });

  it("数でない画面の大きさは2倍", () => {
    expect(scaleFor(NaN, 700)).toBe(2);
  });
});

describe("帰り道の配置", () => {
  it("帰る人の道は、歩いてくる人より一段手前で、足元が画面に収まり、区画の入口より下", () => {
    expect(WALK_Y).toBe(79);
    expect(SCENE_H).toBe(120);
    expect(EXIT_Y).toBe(88);
    expect(WALK_Y).toBeLessThan(EXIT_Y);
    expect(EXIT_Y + PERSON_FOOT).toBeLessThan(SCENE_H);
    expect(EXIT_Y).toBeGreaterThan(SLOT_ENTER_Y);
  });
});
