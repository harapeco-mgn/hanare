import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { RAND_BAND, rand } from "./index";

describe("rand", () => {
  it("0 以上 1 未満で、同じ引数なら同じ値", () => {
    fc.assert(
      fc.property(fc.integer(), fc.nat(), fc.nat(), (seed, turn, index) => {
        const v = rand(seed, turn, index);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        expect(rand(seed, turn, index)).toBe(v);
      }),
    );
  });

  it("種 0 や大きな種でも壊れない", () => {
    for (const seed of [0, 1, -1, 2 ** 31, 2 ** 32, 2 ** 53 - 1]) {
      const v = rand(seed, 0, 0);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("種 0 でも引く番号によって値が変わる", () => {
    const values = new Set([0, 1, 2, 3, 4, 5].map((i) => rand(0, 0, i)));
    expect(values.size).toBe(6);
  });

  it("種 42 の固定値(環境が違っても変わらない)", () => {
    expect(rand(42, 0, 0)).toBe(GOLDEN[0]);
    expect(rand(42, 1, 0)).toBe(GOLDEN[1]);
    expect(rand(42, 0, RAND_BAND.chance)).toBe(GOLDEN[2]);
  });

  it("用途の帯が重ならない", () => {
    expect(RAND_BAND.chance - RAND_BAND.visitor).toBeGreaterThanOrEqual(1000);
  });
});

const GOLDEN = [0.24831838672980666, 0.27925241691991687, 0.8666142716538161];
