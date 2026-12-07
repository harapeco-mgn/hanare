import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createInitialState, play, step, verifyRecord, type Op, type State } from "./index";

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe("再生の検証", () => {
  it("使い切りで終わる記録は、点数・ターン・終わりの理由・最終状態を返す", () => {
    const r = verifyRecord(1, [0, "w", 5, "w", "w"]);
    expect(r).toEqual({
      ok: true,
      score: 1,
      turns: 4,
      endReason: "exhausted",
      state: play(1, [0, "w", 5, "w", "w"]).at(-1) as State,
    });
  });

  it("時間切れで締めた記録と、振り向かれて終わる記録を受け付ける", () => {
    const timeout = verifyRecord(1, [0, 4, "t"]);
    expect(timeout).toMatchObject({ ok: true, endReason: "timeout", turns: 2, score: 0 });
    // 種 1 の1・2人目はどちらもサラリーマン。隣り合う区画に案内すると終わる
    const turned = verifyRecord(1, [3, 4]);
    expect(turned).toMatchObject({ ok: true, endReason: "turned", turns: 2, score: 0 });
  });

  it("点数は最終状態の served と等しい", () => {
    const r = verifyRecord(1, [0, "w", 5, "w", "w"]);
    if (!r.ok) throw new Error("通るはず");
    expect(r.score).toBe(r.state.served);
    expect(r.score).toBe(1);
  });

  const rejects: [string, unknown, number, string][] = [
    ["配列でない記録(文字列)", "0w", 0, "not-array"],
    ["配列でない記録(null)", null, 0, "not-array"],
    ["配列でない記録(オブジェクト)", { length: 1, 0: "t" }, 0, "not-array"],
    ["空の記録", [], 0, "empty"],
    ["NaN", [0, Number.NaN, "t"], 1, "out-of-range"],
    ["Infinity", [Number.POSITIVE_INFINITY, "t"], 0, "out-of-range"],
    ["小数", [1.5, "t"], 0, "out-of-range"],
    ["負の数", [-1, "t"], 0, "out-of-range"],
    ["9", [9, "t"], 0, "out-of-range"],
    ["数字の文字列", ["3", "t"], 0, "bad-op"],
    ["大文字の W", [0, "W"], 1, "bad-op"],
    ["空文字", ["", "t"], 0, "bad-op"],
    ["null", [0, null, "t"], 1, "bad-op"],
    ["true", [true, "t"], 0, "bad-op"],
    ["配列", [[0], "t"], 0, "bad-op"],
    ["オブジェクト", [{ a: 1 }, "t"], 0, "bad-op"],
    ["undefined", [undefined, "t"], 0, "bad-op"],
    ["使用中の区画への案内", [3, 3, "t"], 1, "occupied"],
    ["終わったあとの操作", ["t", 0], 1, "ended"],
    ["使い切りのあとの操作", ["w", "w", "w", "w"], 3, "ended"],
    ["時間切れのあとの時間切れ", ["t", "t"], 1, "ended"],
    ["終わりに達していない記録", [0, 2, 4], 3, "not-ended"],
    ["待たせるで終わらない記録", ["w", "w"], 2, "not-ended"],
  ];
  for (const [name, record, index, reason] of rejects) {
    it(`拒否する: ${name}`, () => {
      expect(verifyRecord(1, record)).toEqual({ ok: false, index, reason });
    });
  }

  it("無効な操作を1つ混ぜた記録は、play は読み飛ばして続行するが、検証は拒否する", () => {
    const record: Op[] = [3, 3, "t"];
    const trail = play(1, record);
    expect(trail).toHaveLength(4);
    expect(trail.at(-1)?.ended).toEqual({ reason: "timeout" });
    expect(trail.at(-1)?.occupancy[3]).not.toBeNull();
    expect(verifyRecord(1, record)).toEqual({ ok: false, index: 1, reason: "occupied" });
  });

  it("疎な配列・巨大な長さ・例外を投げる要素でも、例外を出さず止まらない", () => {
    expect(verifyRecord(1, new Array(2 ** 32 - 1))).toEqual({
      ok: false,
      index: 0,
      reason: "bad-op",
    });
    const hostile = new Proxy([0, "t"], {
      get(target, key, receiver) {
        if (key === "1") throw new Error("読めない");
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const r = verifyRecord(1, hostile);
    expect(r.ok).toBe(false);
  });

  it("百万要素の記録でも、最初の無効な操作で止まる(時間は長さに比例)", () => {
    const big: unknown[] = new Array(1_000_000).fill(0);
    big[0] = 9;
    expect(verifyRecord(1, big)).toEqual({ ok: false, index: 0, reason: "out-of-range" });
    const manyWaits = new Array(1_000_000).fill("w");
    expect(verifyRecord(1, manyWaits)).toEqual({ ok: false, index: 3, reason: "ended" });
  });

  it("拒否の結果に入力の中身が混ざらない", () => {
    const secret = "abc-secret-xyz";
    const r = verifyRecord(1, [secret, "t"]);
    expect(JSON.stringify(r)).not.toContain(secret);
    expect(Object.keys(r).sort()).toEqual(["index", "ok", "reason"]);
  });

  it("入力を書き換えず、同じ入力は同じ結果になる", () => {
    const record = [0, "w", 5, "w", "w"];
    const copy = deepClone(record);
    const a = verifyRecord(1, record);
    const b = verifyRecord(1, record);
    expect(record).toEqual(copy);
    expect(a).toEqual(b);
    if (a.ok && b.ok) expect(a.state).not.toBe(b.state);
  });

  it("種が違えば別の遊びとして再生する(区画に置く人が変わる)", () => {
    const a = verifyRecord(1, [0, 2, "w", "w", "w"]);
    const b = verifyRecord(7, [0, 2, "w", "w", "w"]);
    if (!a.ok || !b.ok) throw new Error("通るはず");
    expect(a.state.occupancy).not.toEqual(b.state.occupancy);
  });
});

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 0, max: 8 }) },
  { weight: 3, arbitrary: fc.constant<Op>("w") },
  { weight: 1, arbitrary: fc.constant<Op>("t") },
  { weight: 1, arbitrary: fc.constantFrom<Op>(-1, 9, 100) },
);

describe("再生の検証(性質)", () => {
  it("生成する記録に、有効・無効・終わった後の操作が実際に混ざる(標本)", () => {
    const sample = fc.sample(fc.array(opArb, { minLength: 1, maxLength: 40 }), {
      numRuns: 300,
      seed: 5,
    });
    const flags = { okCount: 0, notOk: 0, outOfRange: 0, ended: 0, occupied: 0, notEnded: 0 };
    for (const record of sample) {
      const r = verifyRecord(1, record);
      if (r.ok) flags.okCount++;
      else {
        flags.notOk++;
        if (r.reason === "out-of-range") flags.outOfRange++;
        if (r.reason === "ended") flags.ended++;
        if (r.reason === "occupied") flags.occupied++;
        if (r.reason === "not-ended") flags.notEnded++;
      }
    }
    expect(flags.okCount).toBeGreaterThan(5);
    expect(flags.outOfRange).toBeGreaterThan(5);
    expect(flags.ended).toBeGreaterThan(5);
    expect(flags.occupied).toBeGreaterThan(5);
    expect(flags.notEnded).toBeGreaterThan(5);
  });

  it("通れば play の最終状態と深く等しく、score は served と等しい", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5000 }),
        fc.array(opArb, { minLength: 1, maxLength: 40 }),
        (seed, ops) => {
          const r = verifyRecord(seed, ops);
          if (!r.ok) return;
          const last = play(seed, ops).at(-1) as State;
          expect(r.state).toEqual(last);
          expect(r.score).toBe(last.served);
          expect(r.turns).toBe(last.turn);
          expect(r.endReason).toBe(last.ended?.reason);
        },
      ),
      { numRuns: 400 },
    );
  });

  it("有効な操作だけを取り出して終わりまで進めた記録は必ず通る。途中で止めた記録は not-ended", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5000 }),
        fc.array(opArb, { minLength: 1, maxLength: 60 }),
        (seed, ops) => {
          let s = createInitialState(seed);
          const valid: Op[] = [];
          for (const op of ops) {
            const r = step(s, op);
            if (!r.valid) continue;
            valid.push(op);
            s = r.state;
          }
          const r = verifyRecord(seed, valid);
          if (valid.length === 0) {
            expect(r).toEqual({ ok: false, index: 0, reason: "empty" });
          } else if (s.ended !== null) {
            expect(r.ok).toBe(true);
          } else {
            expect(r).toEqual({ ok: false, index: valid.length, reason: "not-ended" });
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it("無効な操作が混じった記録は、検証が拒否し、play は読み飛ばして続行する", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5000 }),
        fc.array(opArb, { minLength: 1, maxLength: 40 }),
        (seed, ops) => {
          const trail = play(seed, ops);
          expect(trail).toHaveLength(ops.length + 1);
          const skipped = ops.some((_, i) => trail[i + 1] === trail[i]);
          if (skipped) expect(verifyRecord(seed, ops).ok).toBe(false);
        },
      ),
      { numRuns: 300 },
    );
  });
});
