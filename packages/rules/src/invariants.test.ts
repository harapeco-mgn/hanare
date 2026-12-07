import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { play, step, visitorAt, type Op, type State } from "./index";

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 10, arbitrary: fc.integer({ min: 0, max: 8 }) },
  { weight: 3, arbitrary: fc.constant<Op>("w") },
  { weight: 1, arbitrary: fc.constant<Op>("t") },
  { weight: 1, arbitrary: fc.constantFrom<Op>(-1, 9, 100, 1.5, Number.NaN) },
);
const opsArb = fc.array(opArb, { maxLength: 50 });
const seedArb = fc.integer({ min: 0, max: 100000 });

function occupants(s: State): number {
  return s.occupancy.filter((o) => o !== null).length;
}

describe("操作列の性質", () => {
  it("生成する操作列に、3種の終わりがすべて出て、範囲外も混ざる(標本)", () => {
    const sample = fc.sample(fc.tuple(seedArb, opsArb), { numRuns: 400, seed: 11 });
    const reasons = new Set<string>();
    let outOfRange = 0;
    let withWait = 0;
    for (const [seed, ops] of sample) {
      const last = play(seed, ops).at(-1) as State;
      if (last.ended !== null) reasons.add(last.ended.reason);
      if (ops.some((o) => typeof o === "number" && !(Number.isInteger(o) && o >= 0 && o <= 8))) {
        outOfRange++;
      }
      if (ops.includes("w")) withWait++;
    }
    expect([...reasons].sort()).toEqual(["exhausted", "timeout", "turned"]);
    expect(outOfRange).toBeGreaterThan(100);
    expect(withWait).toBeGreaterThan(100);
  });

  it("終わったあとは、どの操作も無効で状態が変わらない", () => {
    fc.assert(
      fc.property(seedArb, opsArb, opArb, (seed, ops, extra) => {
        const trail = play(seed, ops);
        const last = trail.at(-1) as State;
        if (last.ended === null) return;
        const r = step(last, extra);
        expect(r.valid).toBe(false);
        expect(r.state).toEqual(last);
        const ends = trail.findIndex((s) => s.ended !== null);
        for (let i = ends + 1; i < trail.length; i++) expect(trail[i]).toEqual(trail[ends]);
      }),
      { numRuns: 400 },
    );
  });

  it("待たせるの残りは 0〜3 で、使った回数は 3 を超えない", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        const trail = play(seed, ops);
        let used = 0;
        for (let i = 1; i < trail.length; i++) {
          const prev = trail[i - 1] as State;
          const cur = trail[i] as State;
          expect(cur.waitsLeft).toBeGreaterThanOrEqual(0);
          expect(cur.waitsLeft).toBeLessThanOrEqual(3);
          expect(cur.waitsLeft).toBeLessThanOrEqual(prev.waitsLeft);
          used += prev.waitsLeft - cur.waitsLeft;
        }
        expect(used).toBeLessThanOrEqual(3);
        expect(used).toBe(3 - (trail.at(-1) as State).waitsLeft);
      }),
      { numRuns: 400 },
    );
  });

  it("同じ種と操作なら、途中経過が深く等しい。入力は書き換えず、状態は参照を共有しない", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        const copy = [...ops];
        Object.freeze(ops);
        const a = play(seed, ops);
        const b = play(seed, ops);
        expect(a).toEqual(b);
        expect(ops).toEqual(copy);
        for (let i = 1; i < a.length; i++) {
          expect(a[i]?.occupancy).not.toBe(b[i]?.occupancy);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("途中の状態を書き換えずに次の状態を作る", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        const trail = play(seed, ops);
        const copies = trail.map(deepClone);
        // 各状態からさらに全操作を試しても、元の状態は変わらない
        for (const s of trail) for (const op of [0, 3, 8, "w", "t"] as const) step(s, op);
        expect(trail.map(deepClone)).toEqual(copies);
      }),
      { numRuns: 100 },
    );
  });

  it("案内した人数 = 点数 + いま区画にいる人数、点数は減らない", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        const trail = play(seed, ops);
        for (const [i, s] of trail.entries()) {
          expect(s.guided).toBe(s.served + occupants(s));
          if (i > 0) expect(s.served).toBeGreaterThanOrEqual((trail[i - 1] as State).served);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("終わりが turned のとき、その区画に人が残っている", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        const last = play(seed, ops).at(-1) as State;
        if (last.ended?.reason === "turned") {
          expect(last.occupancy[last.ended.turnedSlot]).not.toBeNull();
        }
      }),
      { numRuns: 400 },
    );
  });

  it("受付の人は、案内した人数で決まる", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        for (const s of play(seed, ops)) expect(s.reception).toEqual(visitorAt(seed, s.guided));
      }),
      { numRuns: 300 },
    );
  });

  it("待たせるを挟んでも、n 人目の来訪者は変わらない", () => {
    fc.assert(
      fc.property(
        seedArb,
        fc.array(fc.integer({ min: 0, max: 8 }), { maxLength: 10 }),
        (seed, ops) => {
          const withWaits: Op[] = ops.flatMap((o, i): Op[] => (i % 3 === 1 ? ["w", o] : [o]));
          const plain = play(seed, ops);
          const waited = play(seed, withWaits);
          const byGuided = (trail: State[]) =>
            new Map(trail.map((s) => [s.guided, s.reception] as const));
          const a = byGuided(plain);
          const b = byGuided(waited);
          for (const [n, v] of a) if (b.has(n)) expect(b.get(n)).toEqual(v);
        },
      ),
      { numRuns: 300 },
    );
  });
});
