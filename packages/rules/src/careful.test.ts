import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  GREENHOUSE,
  RULE_VERSION,
  VISITOR_CHANCE,
  VISITOR_KINDS,
  VISITOR_TURNS,
  createInitialState,
  guide,
  neighborsOf,
  play,
  step,
  verifyRecord,
  visitorAt,
  type GuideResult,
  type Occupant,
  type Op,
  type State,
  type VisitorKind,
} from "./index";

function ok(result: GuideResult): State {
  if (!result.valid) throw new Error(`操作が無効: ${result.reason}`);
  return result.state;
}

/** 占有を手で組む。placed のキーは区画の番号。 */
function build(
  placed: Record<number, Occupant>,
  reception: VisitorKind,
  seed = 1,
  turn = 0,
): State {
  return {
    seed,
    turn,
    occupancy: Array.from({ length: 9 }, (_, i) => placed[i] ?? null),
    reception: { kind: reception },
    ended: null,
    waitsLeft: 3,
    guided: turn,
    served: 0,
  };
}

const careful = (turnsLeft: number): Occupant => ({ kind: "careful", turnsLeft });
const left = (turnsLeft: number, kind: VisitorKind = "elder"): Occupant => ({ kind, turnsLeft });
const turnsAt = (s: State, slot: number) => s.occupancy[slot]?.turnsLeft;

describe("気を遣う人の型(ルール版 2)", () => {
  it("7種目として並び、基礎の残りターンは 3、確率は持たない", () => {
    expect(RULE_VERSION).toBe(2);
    expect(VISITOR_KINDS).toHaveLength(7);
    expect(VISITOR_KINDS.at(-1)).toBe("careful");
    expect(VISITOR_TURNS.careful).toBe(3);
    expect(VISITOR_CHANCE.careful).toBeNull();
  });

  it("案内された区画で、残りターン 3 の人として置かれる", () => {
    const s = ok(guide(build({}, "careful"), 3));
    expect(s.occupancy[3]).toEqual({ kind: "careful", turnsLeft: 3 });
  });
});

describe("気を遣う人: 2 つ先に人がいると帰るのが 1 回だけ遅れる(例テスト)", () => {
  it("例1: 2 つ先(区画 5)に人がいると、残りが減らず遅れ済みの印が付く(他の人は減る)", () => {
    // 区画 3 の気を遣う人(あと3)、区画 5 のご隠居(あと5)。受付のサラリーマンを区画 0 へ。
    const s = ok(guide(build({ 3: careful(3), 5: left(5) }, "worker"), 0));
    expect(turnsAt(s, 3)).toBe(3);
    expect(s.occupancy[3]?.delayed).toBe(true);
    expect(s.occupancy[5]?.delayed).toBeUndefined();
    expect(turnsAt(s, 5)).toBe(4);
    expect(s.ended).toBeNull();
  });

  it("例2: 左側の 2 つ先(区画 1)でも同じ", () => {
    const s = ok(guide(build({ 3: careful(3), 1: left(5) }, "worker"), 7));
    expect(turnsAt(s, 3)).toBe(3);
    expect(turnsAt(s, 1)).toBe(4);
  });

  it("例3: 2 つ先が空いていれば、普通に 1 減る", () => {
    // 区画 7 は区画 3 から 4 つ先
    const s = ok(guide(build({ 3: careful(3), 7: left(5) }, "worker"), 0));
    expect(turnsAt(s, 3)).toBe(2);
  });

  it("例4: 1 つ先・3 つ先の人は遅れの理由にならない(範囲は 2 つ先だけ)", () => {
    // 区画 3 から 3 つ先(区画 0 と 6)のご隠居。受付のサラリーマンは温室へ。
    const far = ok(guide(build({ 3: careful(3), 0: left(5), 6: left(5) }, "worker"), GREENHOUSE));
    expect(turnsAt(far, 3)).toBe(2);
    // 1 つ先(区画 4)にいる神頼みの人も、遅れには数えない
    const phone: Occupant = { kind: "phone", turnsLeft: null };
    const near = ok(guide(build({ 3: careful(3), 4: phone }, "worker"), 0));
    expect(turnsAt(near, 3)).toBe(2);
  });

  it("例5: 温室は数えない(区画 6 の 2 つ先に温室があっても遅れない)", () => {
    expect(neighborsOf(6, 2)).toEqual([4]);
    const s = ok(guide(build({ 6: careful(3), [GREENHOUSE]: left(5) }, "worker"), 0));
    expect(turnsAt(s, 6)).toBe(2);
  });

  it("例6: 温室の中の気を遣う人は、区画 6 に人がいても遅れない", () => {
    const s = ok(guide(build({ [GREENHOUSE]: careful(3), 6: left(5) }, "worker"), 0));
    expect(turnsAt(s, GREENHOUSE)).toBe(2);
  });

  it("例7: 残り 1 では遅れない(あと1の保証)。そのターンで帰り、点数になる", () => {
    const s = ok(guide(build({ 3: careful(1), 5: left(5) }, "worker"), 0));
    expect(s.occupancy[3]).toBeNull();
    expect(s.served).toBe(1);
  });

  it("例8: 残り 2 以上なら遅れる(残り 2 で止まる)", () => {
    const s = ok(guide(build({ 3: careful(2), 5: left(5) }, "worker"), 0));
    expect(turnsAt(s, 3)).toBe(2);
    expect(s.served).toBe(0);
  });

  it("例9: 案内した瞬間に判定される(同じ状態で、2 つ先へ案内すると遅れ、遠くなら遅れない)", () => {
    const before = build({ 3: careful(3), 0: left(5) }, "worker");
    // 区画 5 は区画 3 の 2 つ先で、区画 0 の人からは 5 つ先。区画 4 でなければ隣り合いにならない
    const near = ok(guide(before, 5));
    expect(turnsAt(near, 3)).toBe(3);
    const far = ok(guide(before, 7));
    expect(turnsAt(far, 3)).toBe(2);
  });

  it("例10: 2 つ先の人が、そのターンに帰る人(あと1)でも、案内した瞬間の占有で見るので遅れる", () => {
    const s = ok(guide(build({ 3: careful(3), 5: left(1, "student") }, "worker"), 0));
    expect(s.occupancy[5]).toBeNull();
    expect(s.served).toBe(1);
    expect(turnsAt(s, 3)).toBe(3);
  });

  it("例11: 新しく案内された気を遣う人は、そのターンには減らない。次の案内から数える", () => {
    const s1 = ok(guide(build({ 5: left(5) }, "careful"), 3));
    expect(turnsAt(s1, 3)).toBe(3);
    // 2 つ先(区画 5)の人がいるので、次の案内でも遅れる
    const s2 = ok(guide({ ...s1, reception: { kind: "worker" } }, 0));
    expect(turnsAt(s2, 3)).toBe(3);
    expect(turnsAt(s2, 5)).toBe(3);
  });

  it("例12: 2 つ違いに気を遣う人どうしが並ぶと、それぞれ 1 回だけ遅れて、その後は帰る", () => {
    const worker = (s: State) => ({ ...s, reception: { kind: "worker" as const } });
    // 区画 3 と 5 の気を遣う人(どちらもあと3)。受付のサラリーマンを区画 0 へ。
    let s = ok(guide(build({ 3: careful(3), 5: careful(3) }, "worker"), 0));
    expect([turnsAt(s, 3), turnsAt(s, 5)]).toEqual([3, 3]); // 1 回目: お互いに遅れる
    expect([s.occupancy[3]?.delayed, s.occupancy[5]?.delayed]).toEqual([true, true]);
    s = ok(guide(worker(s), GREENHOUSE));
    expect([turnsAt(s, 3), turnsAt(s, 5)]).toEqual([2, 2]); // 2 回目: 印があるので普通に減る
    s = ok(guide(worker(s), 7));
    expect([turnsAt(s, 3), turnsAt(s, 5)]).toEqual([1, 1]);
    expect(s.served).toBe(0);
    s = ok(guide(worker(s), 1)); // あと1の人は、案内先の隣でも終わらず、帰る
    expect(s.occupancy[3]).toBeNull();
    expect(s.occupancy[5]).toBeNull();
    expect(s.served).toBe(3); // 区画 0 のサラリーマンも帰る
    expect(s.ended).toBeNull();
  });

  it("例13: 待たせるでも同じ判定で遅れる。印は待たせるでも消費される", () => {
    const s = ok(step(build({ 3: careful(3), 5: left(5), 7: left(5) }, "worker"), "w"));
    expect(turnsAt(s, 3)).toBe(3);
    expect(s.occupancy[3]?.delayed).toBe(true);
    expect(turnsAt(s, 5)).toBe(4);
    expect(turnsAt(s, 7)).toBe(4);
    // 2 回目の待たせる: 印があるので、2 つ先に人がいても減る
    const s2 = ok(step(s, "w"));
    expect(turnsAt(s2, 3)).toBe(2);
    expect(s2.occupancy[3]?.delayed).toBe(true);
  });

  it("例13b: 案内で付いた印は、次の待たせるで遅れの理由にならない(逆順も同じ)", () => {
    const s1 = ok(guide(build({ 3: careful(3), 5: left(5) }, "worker"), 0));
    expect(s1.occupancy[3]?.delayed).toBe(true);
    const s2 = ok(step(s1, "w"));
    expect(turnsAt(s2, 3)).toBe(2);
    // 待たせるで付いた印は、次の案内で消費済み
    const w1 = ok(step(build({ 3: careful(3), 5: left(5) }, "worker"), "w"));
    const w2 = ok(guide(w1, 7));
    expect(turnsAt(w2, 3)).toBe(2);
  });

  it("例13c: 印が付いたあとに、2 つ先へ別の人が来ても遅れない", () => {
    const marked: Occupant = { kind: "careful", turnsLeft: 2, delayed: true };
    const s = ok(guide(build({ 3: marked }, "worker"), 5));
    expect(turnsAt(s, 3)).toBe(1);
    expect(s.occupancy[3]?.delayed).toBe(true);
  });

  it("例13d: 印があっても無くても、残り 1 は必ず帰る", () => {
    for (const delayed of [false, true]) {
      const o: Occupant = delayed
        ? { kind: "careful", turnsLeft: 1, delayed: true }
        : { kind: "careful", turnsLeft: 1 };
      const s = ok(guide(build({ 3: o, 5: left(5) }, "worker"), 0));
      expect(s.occupancy[3]).toBeNull();
      expect(s.served).toBe(1);
    }
  });

  it("例13e: 印は新しいオブジェクトで返り、元の状態は変わらない(参照を共有しない)", () => {
    const before = build({ 3: careful(3), 5: left(5) }, "worker");
    const after = ok(guide(before, 0));
    expect(before.occupancy[3]).toEqual({ kind: "careful", turnsLeft: 3 });
    expect(after.occupancy[3]).not.toBe(before.occupancy[3]);
    const again = ok(guide({ ...after, reception: { kind: "worker" } }, 7));
    expect(after.occupancy[3]).toEqual({ kind: "careful", turnsLeft: 3, delayed: true });
    expect(again.occupancy[3]).not.toBe(after.occupancy[3]);
  });

  it("例14: 2 つ先の人が居続けても、遅れるのは最初の 1 回だけ。残りが 1 になれば帰る", () => {
    // 区画 3 の気を遣う人(あと3)、区画 5 のご隠居(あと5)。毎回、受付のサラリーマンを遠くへ。
    let s = ok(guide(build({ 3: careful(3), 5: left(5) }, "worker"), 0));
    expect([turnsAt(s, 3), turnsAt(s, 5)]).toEqual([3, 4]); // 遅れる
    s = ok(guide({ ...s, reception: { kind: "worker" } }, GREENHOUSE));
    expect([turnsAt(s, 3), turnsAt(s, 5)]).toEqual([2, 3]); // 区画 5 が居ても減る
    s = ok(guide({ ...s, reception: { kind: "worker" } }, 7));
    expect(turnsAt(s, 3)).toBe(1);
    s = ok(guide({ ...s, reception: { kind: "worker" } }, 1));
    expect(s.occupancy[3]).toBeNull(); // 最大でも 残り + 1 ターンで帰る
  });

  it("例14b: 2 つ先が空いていれば、印は付かない(遅れを取っておける)", () => {
    const s = ok(guide(build({ 3: careful(3), 7: left(5) }, "worker"), 0));
    expect(s.occupancy[3]).toEqual({ kind: "careful", turnsLeft: 2 });
    // その後に 2 つ先へ人が来れば、そこで初めて遅れる
    const s2 = ok(guide({ ...s, reception: { kind: "worker" } }, 5));
    expect(s2.occupancy[3]).toEqual({ kind: "careful", turnsLeft: 2, delayed: true });
  });
});

describe("気を遣う人: 入れ違いとの衝突(あと1の保証を優先)", () => {
  it("例15: あと1の気を遣う人の隣へ案内しても終わらない。2 つ先に人がいても、そのターンで帰る", () => {
    // 区画 3 の気を遣う人(あと1)、区画 5 のご隠居。受付のサラリーマンを区画 2(隣)へ
    const s = ok(guide(build({ 3: careful(1), 5: left(5) }, "worker"), 2));
    expect(s.ended).toBeNull();
    expect(s.occupancy[3]).toBeNull();
    expect(s.served).toBe(1);
    expect(turnsAt(s, 2)).toBe(3);
  });

  it("例16: あと2の気を遣う人の隣へ案内すると、普通の人と同じく終わる(振り向く)", () => {
    const r = ok(guide(build({ 3: careful(2) }, "worker"), 2));
    expect(r.ended).toEqual({ reason: "turned", turnedSlot: 3 });
  });

  it("例17: 気を遣う人どうしは、隣り合うと普通に終わる(お花見帰りの例外は使えない)", () => {
    const r = ok(guide(build({ 3: careful(3) }, "careful"), 4));
    expect(r.ended).toEqual({ reason: "turned", turnedSlot: 3 });
  });

  it("例18: お花見帰りの人の隣に気を遣う人を案内しても終わる", () => {
    const r = ok(guide(build({ 3: left(4, "hanami") }, "careful"), 4));
    expect(r.ended).toEqual({ reason: "turned", turnedSlot: 3 });
  });
});

describe("気を遣う人: 種を固定した通しの例", () => {
  it("序盤(0〜7 人目)には出ない。中盤から出る(種 1 の 9・10 人目)", () => {
    for (let s = 0; s < 400; s++) {
      for (let i = 0; i < 8; i++) expect(visitorAt(s, i).kind).not.toBe("careful");
    }
    // 別言語(Python)の再実装で求めた値
    const kinds = Array.from({ length: 13 }, (_, i) => visitorAt(1, i).kind);
    expect(kinds).toEqual([
      "worker",
      "worker",
      "worker",
      "worker",
      "elder",
      "student",
      "student",
      "worker",
      "student",
      "careful",
      "careful",
      "phone",
      "hanami",
    ]);
  });

  it("種 1 を手でたどる: 2 人目の気を遣う人が 2 つ先に着くと、先にいた人も後の人も 1 回だけ 3 のまま", () => {
    // 各案内のあとの占有(区画: 残りターン)と、点数。手で追った値。
    const steps: { op: Op; occ: Record<number, string>; served: number }[] = [
      { op: 0, occ: { 0: "worker3" }, served: 0 },
      { op: 3, occ: { 0: "worker2", 3: "worker3" }, served: 0 },
      { op: 6, occ: { 0: "worker1", 3: "worker2", 6: "worker3" }, served: 0 },
      // あと1の人(区画 0)の隣へ案内しても終わらない(入れ違い)
      { op: 1, occ: { 1: "worker3", 3: "worker1", 6: "worker2" }, served: 1 },
      { op: 8, occ: { 1: "worker2", 6: "worker1", 8: "elder5" }, served: 2 },
      { op: 4, occ: { 1: "worker1", 4: "student1", 8: "elder4" }, served: 3 },
      { op: 6, occ: { 6: "student1", 8: "elder3" }, served: 5 },
      { op: 0, occ: { 0: "worker3", 8: "elder2" }, served: 6 },
      { op: 3, occ: { 0: "worker2", 3: "student1", 8: "elder1" }, served: 6 },
      // 9 人目: 気を遣う人を区画 5 へ。まだ減らさない。区画 3 の人(あと1)と温室の人が帰る
      { op: 5, occ: { 0: "worker1", 5: "careful3" }, served: 8 },
      // 10 人目: 気を遣う人を区画 7(区画 5 の 2 つ先)へ。区画 5 の人は据え置き、区画 0 が帰る
      { op: 7, occ: { 5: "careful3", 7: "careful3" }, served: 9 },
      // 12 人目(神頼みの人)を区画 0 へ。区画 5 は印が付いているので、2 つ先(区画 7)に人がいても減る。
      // 区画 7 は初めての遅れ(2 つ先の区画 5 に人がいる)
      { op: 0, occ: { 0: "phone-", 5: "careful2", 7: "careful3" }, served: 9 },
    ];
    const show = (s: State): Record<number, string> =>
      Object.fromEntries(
        s.occupancy.flatMap((o, i) => (o === null ? [] : [[i, `${o.kind}${o.turnsLeft ?? "-"}`]])),
      );
    let state = createInitialState(1);
    for (const [k, step1] of steps.entries()) {
      state = ok(step(state, step1.op));
      expect([k, show(state), state.served, state.ended]).toEqual([
        k,
        step1.occ,
        step1.served,
        null,
      ]);
    }
    // 同じ記録を再生検証しても、同じ最終状態になる(時間切れで締める)
    const record: Op[] = [...steps.map((s) => s.op), "t"];
    const v = verifyRecord(1, record);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.state.occupancy).toEqual(state.occupancy);
      expect(v.score).toBe(9);
      expect(v.state.occupancy[7]).toEqual({ kind: "careful", turnsLeft: 3, delayed: true });
      expect(v.endReason).toBe("timeout");
    }
    // 遅れなしの人(サラリーマン)なら、同じ並びで 3 → 2 と減る(気を遣う人だけの違い)
    const plain = build({ 5: left(3, "worker") }, "worker");
    expect(turnsAt(ok(guide(plain, 7)), 5)).toBe(2);
  });
});

/** でたらめな操作列(早く終わることが多い。同じ結果になることの確認に使う)。 */
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 10, arbitrary: fc.integer({ min: 0, max: 8 }) },
  { weight: 2, arbitrary: fc.constant<Op>("w") },
  { weight: 1, arbitrary: fc.constant<Op>("t") },
);
const opsArb = fc.array(opArb, { maxLength: 60 });
const seedArb = fc.integer({ min: 0, max: 100000 });

/**
 * 終わらない置き場所の中から選ぶ操作列。選び方(picks)の番号を、置ける場所の数で割った余りで決める。
 * 置ける場所が無ければ待たせる。気を遣う人が出る中盤(8 人目以降)まで進みやすい。
 */
function opsFromPicks(seed: number, picks: readonly number[]): Op[] {
  const ops: Op[] = [];
  let state = createInitialState(seed);
  for (const pick of picks) {
    if (state.ended !== null) break;
    const safe = Array.from({ length: 9 }, (_, p) => p).filter((p) => {
      const r = step(state, p);
      return r.valid && r.state.ended === null;
    });
    const op: Op = safe.length === 0 ? "w" : (safe[pick % safe.length] as number);
    ops.push(op);
    state = step(state, op).state;
  }
  return ops;
}
const picksArb = fc.array(fc.integer({ min: 0, max: 50 }), { minLength: 10, maxLength: 90 });
const playedArb = fc
  .tuple(seedArb, picksArb)
  .map(([seed, picks]) => ({ seed, ops: opsFromPicks(seed, picks) }));

describe("気を遣う人: 性質テスト", () => {
  it("標本に、気を遣う人が出て、遅れが実際に起きる", () => {
    const sample = fc.sample(playedArb, { numRuns: 300, seed: 5 });
    let withCareful = 0;
    let delayed = 0;
    for (const { seed, ops } of sample) {
      const trail = play(seed, ops);
      if (trail.some((s) => s.occupancy.some((o) => o?.kind === "careful"))) withCareful++;
      for (let i = 1; i < trail.length; i++) {
        const prev = trail[i - 1] as State;
        const cur = trail[i] as State;
        prev.occupancy.forEach((o, slot) => {
          const now = cur.occupancy[slot];
          if (o?.kind === "careful" && now?.kind === "careful" && now.turnsLeft === o.turnsLeft) {
            delayed++;
          }
        });
      }
    }
    expect(withCareful).toBeGreaterThan(30);
    expect(delayed).toBeGreaterThan(10);
  });

  it("同じ種と記録なら、同じ結果(play も verifyRecord も)", () => {
    fc.assert(
      fc.property(seedArb, opsArb, (seed, ops) => {
        expect(play(seed, ops)).toEqual(play(seed, ops));
        const record = [...ops, "t" as Op];
        expect(verifyRecord(seed, record)).toEqual(verifyRecord(seed, record));
      }),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        expect(play(seed, ops)).toEqual(play(seed, ops));
      }),
      { numRuns: 100 },
    );
  });

  it("有効な操作だけの記録を verifyRecord で再生すると、play の最終状態と一致する", () => {
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        // 終わっていなければ時間切れで締める(終わりに達しない記録は拒否されるため)
        const last = play(seed, ops).at(-1) as State;
        const record: Op[] = last.ended === null ? [...ops, "t"] : ops;
        const v = verifyRecord(seed, record);
        expect(v.ok).toBe(true);
        if (v.ok) {
          expect(v.state).toEqual(play(seed, record).at(-1));
          expect(v.score).toBe(v.state.served);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("残りターンは 1 以上で、気を遣う人は 3 以下。どの人も残りターンが増えない", () => {
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        const trail = play(seed, ops);
        trail.forEach((cur, i) => {
          cur.occupancy.forEach((o, slot) => {
            if (o === null) return;
            if (o.turnsLeft !== null) expect(o.turnsLeft).toBeGreaterThanOrEqual(1);
            if (o.kind === "careful") expect(o.turnsLeft).toBeLessThanOrEqual(3);
            const before = i === 0 ? null : (trail[i - 1] as State).occupancy[slot];
            if (before !== null && before !== undefined && before.kind === o.kind) {
              if (o.turnsLeft !== null) {
                expect(o.turnsLeft).toBeLessThanOrEqual(before.turnsLeft as number);
              }
            }
          });
        });
      }),
      { numRuns: 400 },
    );
  });

  it("使用中の区画には案内できず、状態も変わらない", () => {
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        for (const s of play(seed, ops)) {
          if (s.ended !== null) continue;
          s.occupancy.forEach((o, slot) => {
            if (o === null) return;
            const r = step(s, slot);
            expect(r.valid).toBe(false);
            expect(r.state).toEqual(s);
          });
        }
      }),
      { numRuns: 100 },
    );
  });

  it("気を遣う人は、2 つ先(温室を除く)に人がいて残り 2 以上で未遅れのときだけ据え置かれ(印が付く)、残り 1 は必ず帰る", () => {
    let checked = 0;
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        const trail = play(seed, ops);
        ops.forEach((op, k) => {
          const prev = trail[k] as State;
          const cur = trail[k + 1] as State;
          if (prev.ended !== null || op === "t") return;
          if (op === "w" && prev.waitsLeft <= 1) return; // 使い切りは何も動かさない
          const place = op === "w" ? -1 : (op as number);
          prev.occupancy.forEach((o, slot) => {
            if (o === null || o.kind !== "careful" || slot === place) return;
            const t = o.turnsLeft as number;
            const twoAway = neighborsOf(slot, 2).some(
              (n) => n === place || prev.occupancy[n] !== null,
            );
            const next = cur.occupancy[slot];
            checked++;
            if (t >= 2 && twoAway && o.delayed !== true) {
              expect(next).toEqual({ kind: "careful", turnsLeft: t, delayed: true });
            } else if (t === 1) expect(next).toBeNull();
            else if (o.delayed === true) {
              expect(next).toEqual({ kind: "careful", turnsLeft: t - 1, delayed: true });
            } else expect(next).toEqual({ kind: "careful", turnsLeft: t - 1 });
          });
        });
      }),
      { numRuns: 300 },
    );
    expect(checked).toBeGreaterThan(100);
  });

  it("気を遣う人 1 人あたりの遅れは高々 1 回で、置かれてから 4 回目の進みまでに必ず帰る(詰まらない)", () => {
    let persons = 0;
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        const trail = play(seed, ops);
        // 区画ごとに、いまいる気を遣う人の「遅れた回数」と「進みを生き延びた回数」を数える
        const delays: number[] = Array.from({ length: 9 }, () => 0);
        const aged: number[] = Array.from({ length: 9 }, () => 0);
        for (let i = 1; i < trail.length; i++) {
          const prev = trail[i - 1] as State;
          const cur = trail[i] as State;
          const aging = cur.turn === prev.turn + 1; // 時間切れと待たせる使い切りは進まない
          prev.occupancy.forEach((o, slot) => {
            if (o?.kind !== "careful") return;
            const now = cur.occupancy[slot];
            if (!aging) return;
            if (now === null || now === undefined || now.kind !== "careful") {
              delays[slot] = 0;
              aged[slot] = 0;
              return;
            }
            // 案内した先の人は、進みの対象外(prev では空きなので、ここには来ない)
            aged[slot] = (aged[slot] as number) + 1;
            if (now.turnsLeft === o.turnsLeft) delays[slot] = (delays[slot] as number) + 1;
            expect(delays[slot]).toBeLessThanOrEqual(1);
            expect(aged[slot]).toBeLessThanOrEqual(3);
            if (now.turnsLeft === o.turnsLeft) expect(now.delayed).toBe(true);
          });
          // 帰った区画に別の人が置かれても、数え直す(置かれた人は進みの対象外)
          cur.occupancy.forEach((o, slot) => {
            if (o !== null && prev.occupancy[slot] === null) {
              delays[slot] = 0;
              aged[slot] = 0;
              if (o.kind === "careful") persons++;
            }
          });
        }
      }),
      { numRuns: 400 },
    );
    expect(persons).toBeGreaterThan(30);
  });

  it("印は気を遣う人だけが持ち、付いたら消えない。ほかの人の形は変わらない", () => {
    fc.assert(
      fc.property(playedArb, ({ seed, ops }) => {
        const trail = play(seed, ops);
        trail.forEach((cur, i) => {
          cur.occupancy.forEach((o, slot) => {
            if (o === null) return;
            if (o.kind !== "careful") expect(o.delayed).toBeUndefined();
            const before = i === 0 ? null : (trail[i - 1] as State).occupancy[slot];
            if (before?.delayed === true) expect(o.delayed).toBe(true);
          });
        });
      }),
      { numRuns: 200 },
    );
  });
});
