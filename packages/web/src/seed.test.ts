import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chooseSeed, parseSeedParam, randomSeed } from "./seed";

describe("種", () => {
  it("乱数が0なら種は0、1に近ければ上限になる", () => {
    expect(randomSeed(() => 0)).toBe(0);
    expect(randomSeed(() => 0.9999999999999999)).toBe(4294967295);
  });

  it("同じ乱数なら同じ種で、常に0以上4294967295以下の整数", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), (r) => {
        const seed = randomSeed(() => r);
        expect(seed).toBe(randomSeed(() => r));
        expect(Number.isInteger(seed)).toBe(true);
        expect(seed).toBeGreaterThanOrEqual(0);
        expect(seed).toBeLessThanOrEqual(4294967295);
      }),
    );
  });

  it("乱数の関数を渡さなければ、範囲内の整数が返る", () => {
    const seed = randomSeed();
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThanOrEqual(4294967295);
  });
});

describe("種の指定(?seed=)", () => {
  it("範囲内の整数は採用する", () => {
    expect(parseSeedParam("?seed=0", true)).toBe(0);
    expect(parseSeedParam("?seed=12345", true)).toBe(12345);
    expect(parseSeedParam("?a=1&seed=4294967295", true)).toBe(4294967295);
  });

  it("開発サーバーでなければ無視する", () => {
    expect(parseSeedParam("?seed=12345", false)).toBeNull();
  });

  it("整数でない、範囲外、空、重複などは無視する", () => {
    const bad = [
      "",
      "?",
      "?seed=",
      "?seed=abc",
      "?seed=1.5",
      "?seed=-1",
      "?seed=4294967296",
      "?seed=1e3",
      "?seed=0x10",
      "?seed=%20",
      "?seed=%E0%A4%A",
      "?seed=１２",
      "?seed=99999999999999999999",
      "?seed=+5",
      "?seed=007",
    ];
    for (const q of bad) expect(parseSeedParam(q, true)).toBeNull();
  });

  it("採用できれば指定の種、できなければ乱数の種になる", () => {
    expect(chooseSeed("?seed=77", true, () => 0.5)).toBe(77);
    expect(chooseSeed("?seed=abc", true, () => 0)).toBe(0);
    expect(chooseSeed("?seed=77", false, () => 0)).toBe(0);
  });
});
