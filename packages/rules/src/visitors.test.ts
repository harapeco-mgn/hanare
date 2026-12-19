import { describe, expect, it } from "vitest";
import { VISITOR_KINDS, createInitialState, visitorAt, type VisitorKind } from "./index";

/**
 * Python で rand と抽選を独立に再実装して作った値([種, ターン, 種類])。
 * ルール版 2 で、気を遣う人(careful)を中盤から加え、中盤・終盤の重みの合計が変わった
 * (中盤 12→13、終盤 14→15)。そのため中盤・終盤(ターン 8 以降)の値は版 1 から変わった。
 * 序盤(ターン 0〜7)は重みが同じなので、版 1 の値のまま。
 */
const GOLDEN: [number, number, VisitorKind][] = [
  [1, 7, "worker"],
  [1, 8, "student"],
  [1, 19, "elder"],
  [1, 20, "worker"],
  [2, 7, "worker"],
  [2, 8, "phone"],
  [2, 19, "elder"],
  [2, 20, "worker"],
  [3, 7, "worker"],
  [3, 8, "worker"],
  [3, 19, "scroll"],
  [3, 20, "worker"],
  [4, 7, "student"],
  [4, 8, "student"],
  [4, 19, "worker"],
  [4, 20, "elder"],
  [5, 7, "student"],
  [5, 8, "student"],
  [5, 19, "hanami"],
  [5, 20, "elder"],
  [6, 7, "worker"],
  [6, 8, "worker"],
  [6, 19, "worker"],
  [6, 20, "phone"],
  [7, 7, "elder"],
  [7, 8, "student"],
  [7, 19, "hanami"],
  [7, 20, "student"],
  [8, 7, "worker"],
  [8, 8, "student"],
  [8, 19, "elder"],
  [8, 20, "student"],
  [9, 7, "worker"],
  [9, 8, "hanami"],
  [9, 19, "elder"],
  [9, 20, "hanami"],
  [10, 7, "worker"],
  [10, 8, "student"],
  [10, 19, "elder"],
  [10, 20, "careful"],
  [11, 7, "student"],
  [11, 8, "student"],
  [11, 19, "careful"],
  [11, 20, "student"],
  [12, 7, "student"],
  [12, 8, "student"],
  [12, 19, "hanami"],
  [12, 20, "phone"],
  [1, 0, "worker"],
  [1, 3, "worker"],
  [1, 9, "careful"],
  [1, 12, "hanami"],
  [1, 21, "hanami"],
  [1, 30, "worker"],
  [7, 0, "worker"],
  [7, 3, "student"],
  [7, 9, "careful"],
  [7, 12, "elder"],
  [7, 21, "student"],
  [7, 30, "elder"],
  [42, 0, "student"],
  [42, 3, "worker"],
  [42, 8, "elder"],
  [42, 9, "hanami"],
  [42, 12, "elder"],
  [42, 19, "student"],
  [42, 20, "phone"],
  [42, 21, "hanami"],
  [42, 30, "student"],
  [2024, 0, "worker"],
  [2024, 9, "worker"],
  [2024, 12, "phone"],
  [2024, 21, "student"],
  [2024, 30, "phone"],
  [123456, 0, "elder"],
  [123456, 9, "worker"],
  [123456, 12, "phone"],
  [123456, 19, "careful"],
  [123456, 20, "hanami"],
  [123456, 21, "elder"],
  [123456, 30, "elder"],
];

const seeds = Array.from({ length: 400 }, (_, i) => i);
const kindsAt = (from: number, to: number) => {
  const found = new Set<VisitorKind>();
  for (const seed of seeds) for (let t = from; t <= to; t++) found.add(visitorAt(seed, t).kind);
  return found;
};

describe("来訪者の抽選", () => {
  it("別言語の再実装で作った固定値と一致する(境界 7/8・19/20 を含む)", () => {
    for (const [seed, turn, kind] of GOLDEN) {
      expect([seed, turn, visitorAt(seed, turn).kind]).toEqual([seed, turn, kind]);
    }
  });

  it("同じ種とターンなら同じ種類", () => {
    for (const seed of seeds.slice(0, 50)) {
      for (const t of [0, 7, 8, 19, 20, 25]) {
        expect(visitorAt(seed, t)).toEqual(visitorAt(seed, t));
      }
    }
  });

  it("序盤(ターン0〜7)は学生・サラリーマン・ご隠居だけが出る(気を遣う人は出ない)", () => {
    expect(kindsAt(0, 7)).toEqual(new Set(["student", "worker", "elder"]));
  });

  it("中盤(ターン8〜19)と終盤(20以上)は7種とも出る", () => {
    expect(kindsAt(8, 19)).toEqual(new Set(VISITOR_KINDS));
    expect(kindsAt(20, 40)).toEqual(new Set(VISITOR_KINDS));
  });

  it("標本の割合が重みに近い(終盤は 2/3/2/2/2/3/1 の15分の1ずつ)", () => {
    const counts = new Map<VisitorKind, number>();
    const n = 20000;
    for (let seed = 0; seed < n; seed++) {
      const k = visitorAt(seed, 25).kind;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const expected: Record<VisitorKind, number> = {
      student: 2 / 15,
      worker: 3 / 15,
      elder: 2 / 15,
      phone: 2 / 15,
      scroll: 2 / 15,
      hanami: 3 / 15,
      careful: 1 / 15,
    };
    for (const k of VISITOR_KINDS) {
      expect(Math.abs((counts.get(k) ?? 0) / n - expected[k])).toBeLessThan(0.02);
    }
  });

  it("標本の割合が重みに近い(中盤は 2/3/2/2/1/2/1 の13分の1ずつ)", () => {
    const counts = new Map<VisitorKind, number>();
    const n = 20000;
    for (let seed = 0; seed < n; seed++) {
      const k = visitorAt(seed, 12).kind;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const expected: Record<VisitorKind, number> = {
      student: 2 / 13,
      worker: 3 / 13,
      elder: 2 / 13,
      phone: 2 / 13,
      scroll: 1 / 13,
      hanami: 2 / 13,
      careful: 1 / 13,
    };
    for (const k of VISITOR_KINDS) {
      expect(Math.abs((counts.get(k) ?? 0) / n - expected[k])).toBeLessThan(0.02);
    }
  });

  it("開始時の受付は、ターン0の抽選と同じ", () => {
    for (const seed of seeds.slice(0, 30)) {
      expect(createInitialState(seed).reception).toEqual(visitorAt(seed, 0));
    }
  });
});
