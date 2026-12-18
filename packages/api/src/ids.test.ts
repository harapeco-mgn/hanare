import { describe, expect, it } from "vitest";
import { newSeed, newSessionId } from "./ids";

describe("種と ID", () => {
  it("種は 32bit の符号なし整数", () => {
    for (let i = 0; i < 200; i++) {
      const s = newSeed();
      expect(Number.isInteger(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(2 ** 32);
    }
  });

  it("種は毎回同じにならない", () => {
    expect(new Set(Array.from({ length: 50 }, newSeed)).size).toBeGreaterThan(45);
  });

  it("ID は 26 文字で、時刻の順に並ぶ", () => {
    const zero = new Uint8Array(10);
    const a = newSessionId(1_700_000_000_000, zero);
    const b = newSessionId(1_700_000_001_000, zero);
    expect(a).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(a < b).toBe(true);
  });

  it("同じ時刻と乱数なら同じ ID、乱数が違えば別の ID", () => {
    const r1 = new Uint8Array(10).fill(1);
    const r2 = new Uint8Array(10).fill(2);
    expect(newSessionId(5, r1)).toBe(newSessionId(5, r1));
    expect(newSessionId(5, r1)).not.toBe(newSessionId(5, r2));
  });

  it("乱数を省くと実行ごとに別の ID", () => {
    expect(newSessionId(5)).not.toBe(newSessionId(5));
  });
});
