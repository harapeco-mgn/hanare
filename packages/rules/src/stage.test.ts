import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  SCORE_ATTACK,
  STAGES,
  STAGE_IDS,
  createInitialState,
  guide,
  isStageId,
  neighborsOf,
  play,
  step,
  verifyRecord,
  type Op,
  type Occupant,
  type StageId,
  type State,
} from "./index";

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** 空の盤面に、指定の区画だけ人を置いた状態を作る。 */
function withOccupants(
  stage: StageId | undefined,
  placed: Record<number, Occupant>,
  patch: Partial<State> = {},
): State {
  const base = createInitialState(1, stage);
  const occupancy = base.occupancy.map((_, i) => placed[i] ?? null);
  return { ...base, occupancy, ...patch };
}

/**
 * 終わらない置き場所(クリアは可)から、prefs の数で選んで進めた操作列。無ければ待たせる。
 * ランダムな操作列ではクリアまでなかなか届かないので、性質テストの入力に使う。
 */
function safeRecord(seed: number, stage: StageId | undefined, prefs: readonly number[]): Op[] {
  let state = createInitialState(seed, stage);
  const ops: Op[] = [];
  for (const pref of prefs) {
    if (state.ended !== null) break;
    const safe: number[] = [];
    for (let p = 0; p < state.occupancy.length; p++) {
      const r = step(state, p);
      if (r.valid && (r.state.ended === null || r.state.ended.reason === "cleared")) safe.push(p);
    }
    const op: Op = safe.length === 0 ? "w" : (safe[pref % safe.length] as number);
    ops.push(op);
    state = step(state, op).state;
  }
  return ops;
}

const worker = (turnsLeft = 3): Occupant => ({ kind: "worker", turnsLeft });

describe("ステージの近接の表(人が確認した図と同じ)", () => {
  it("1 列 8 区画: 両端はつながらない", () => {
    expect(STAGES.line8.adjacency).toEqual([
      [1],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 6],
      [5, 7],
      [6],
    ]);
    expect(STAGES.line8.slotCount).toBe(8);
    expect(STAGES.line8.greenhouse).toBe(8);
  });

  it("1 列 5 区画: 両端はつながらない", () => {
    expect(STAGES.line5.adjacency).toEqual([[1], [0, 2], [1, 3], [2, 4], [3]]);
    expect(STAGES.line5.greenhouse).toBe(5);
    expect(STAGES.line5.placeCount).toBe(6);
  });

  it("円形 6 区画: 端がつながる(0 と 5 が近接)", () => {
    expect(STAGES.ring6.adjacency).toEqual([
      [1, 5],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [0, 4],
    ]);
    expect(STAGES.ring6.greenhouse).toBe(6);
    expect(STAGES.ring6.placeCount).toBe(7);
  });

  it("スコアアタックの盤面は 1 列 8 区画と同じ並びで、規定人数がない", () => {
    expect(SCORE_ATTACK.adjacency).toEqual(STAGES.line8.adjacency);
    expect(SCORE_ATTACK.clearAt).toBeNull();
  });

  it("規定人数(案)", () => {
    expect(STAGE_IDS.map((id) => STAGES[id].clearAt)).toEqual([15, 12, 15]);
  });

  it("どのステージも、表は対称で、自分自身を含まず、昇順で、温室を含まない", () => {
    for (const def of [SCORE_ATTACK, ...STAGE_IDS.map((id) => STAGES[id])]) {
      def.adjacency.forEach((list, a) => {
        expect(list).toEqual([...list].sort((x, y) => x - y));
        expect(list).not.toContain(a);
        for (const b of list) {
          expect(b).toBeLessThan(def.slotCount);
          expect(def.adjacency[b]).toContain(a);
        }
      });
    }
  });

  it("ステージ ID の判定", () => {
    expect(STAGE_IDS.every((id) => isStageId(id))).toBe(true);
    for (const bad of [
      "line9",
      "",
      "toString",
      "__proto__",
      "constructor",
      null,
      5,
      undefined,
      {},
    ]) {
      expect(isStageId(bad)).toBe(false);
    }
  });
});

describe("neighborsOf(ステージつき)", () => {
  it("省くとスコアアタックと同じ", () => {
    for (let slot = 0; slot < 8; slot++) {
      expect(neighborsOf(slot, 1)).toEqual(neighborsOf(slot, 1, "line8"));
      expect(neighborsOf(slot, 2)).toEqual(neighborsOf(slot, 2, "line8"));
    }
  });

  it("円形は端がつながる(距離 1 も 2 も)", () => {
    expect(neighborsOf(0, 1, "ring6")).toEqual([1, 5]);
    expect(neighborsOf(5, 1, "ring6")).toEqual([0, 4]);
    expect(neighborsOf(0, 2, "ring6")).toEqual([2, 4]);
    expect(neighborsOf(5, 2, "ring6")).toEqual([1, 3]);
    expect(neighborsOf(0, 3, "ring6")).toEqual([3]);
    expect(neighborsOf(0, 4, "ring6")).toEqual([]);
  });

  it("1 列は端でつながらない", () => {
    expect(neighborsOf(0, 1, "line5")).toEqual([1]);
    expect(neighborsOf(4, 1, "line5")).toEqual([3]);
    expect(neighborsOf(0, 2, "line5")).toEqual([2]);
    expect(neighborsOf(4, 2, "line5")).toEqual([2]);
  });

  it("温室と範囲外は空(温室の番号はステージごとに違う)", () => {
    expect(neighborsOf(5, 1, "line5")).toEqual([]);
    expect(neighborsOf(6, 1, "ring6")).toEqual([]);
    expect(neighborsOf(6, 1, "line5")).toEqual([]);
    expect(neighborsOf(8, 1, "line8")).toEqual([]);
    expect(neighborsOf(-1, 1, "ring6")).toEqual([]);
  });

  it("近接は対称(a が b の距離 d なら、b も a の距離 d)", () => {
    for (const id of STAGE_IDS) {
      const n = STAGES[id].slotCount;
      for (let a = 0; a < n; a++) {
        for (let d = 1; d <= n; d++) {
          for (const b of neighborsOf(a, d, id)) expect(neighborsOf(b, d, id)).toContain(a);
        }
      }
    }
  });
});

describe("ステージの状態と案内", () => {
  it("スコアアタックの状態はステージを持たず、ステージ制の状態は持つ", () => {
    expect("stage" in createInitialState(1)).toBe(false);
    expect(createInitialState(1, "ring6").stage).toBe("ring6");
  });

  it("盤面の大きさがステージで決まる(区画 + 温室)", () => {
    expect(createInitialState(1).occupancy).toHaveLength(9);
    expect(createInitialState(1, "line8").occupancy).toHaveLength(9);
    expect(createInitialState(1, "line5").occupancy).toHaveLength(6);
    expect(createInitialState(1, "ring6").occupancy).toHaveLength(7);
  });

  it("温室の番号はステージごとに違い、その先は範囲外", () => {
    expect(guide(createInitialState(1, "line5"), 5).valid).toBe(true);
    expect(guide(createInitialState(1, "line5"), 6)).toMatchObject({
      valid: false,
      reason: "out-of-range",
    });
    expect(guide(createInitialState(1, "ring6"), 6).valid).toBe(true);
    expect(guide(createInitialState(1, "ring6"), 7)).toMatchObject({
      valid: false,
      reason: "out-of-range",
    });
    expect(guide(createInitialState(1), 8).valid).toBe(true);
  });

  it("案内したあともステージは変わらない(案内・待たせる)", () => {
    const a = step(createInitialState(1, "ring6"), 0).state;
    expect(a.stage).toBe("ring6");
    expect(step(a, "w").state.stage).toBe("ring6");
    expect("stage" in step(createInitialState(1), 0).state).toBe(false);
  });

  it("円形では 0 と 5 が近接。同じ 2 手は、1 列 8 区画なら終わらない(種 1 は最初の 2 人がサラリーマン)", () => {
    expect(play(1, [0, 5], "ring6").at(-1)?.ended).toEqual({ reason: "turned", turnedSlot: 0 });
    expect(play(1, [0, 5], "line5").at(-1)?.ended).toBeNull();
    expect(play(1, [0, 5], "line8").at(-1)?.ended).toBeNull();
    expect(play(1, [0, 7]).at(-1)?.ended).toBeNull();
  });

  it("温室は円形でも近接に数えない(温室の隣の区画へ案内しても終わらない)", () => {
    expect(play(1, [6, 0], "ring6").at(-1)?.ended).toBeNull();
    expect(play(1, [6, 5], "ring6").at(-1)?.ended).toBeNull();
    expect(play(1, [5, 4], "line5").at(-1)?.ended).toBeNull();
    expect(play(1, [5, 0], "line5").at(-1)?.ended).toBeNull();
  });

  it("気を遣う人の 2 つ先も、円形では端をまたいで数える", () => {
    const careful: Occupant = { kind: "careful", turnsLeft: 3 };
    // 区画 0 の 2 つ先は、円形なら 2 と 4。区画 4 に人がいれば遅れる
    const ring = withOccupants("ring6", { 0: careful, 4: worker() });
    expect(step(ring, "w").state.occupancy[0]).toEqual({
      kind: "careful",
      turnsLeft: 3,
      delayed: true,
    });
    // 区画 0 から見て、1 列の 5 区画では 4 は 4 つ先。遅れない
    const line = withOccupants("line5", { 0: careful, 4: worker() });
    expect(step(line, "w").state.occupancy[0]).toEqual({ kind: "careful", turnsLeft: 2 });
    // 円形でも 3 つ先(区画 3)は 2 つ先ではない
    const far = withOccupants("ring6", { 0: careful, 3: worker() });
    expect(step(far, "w").state.occupancy[0]).toEqual({ kind: "careful", turnsLeft: 2 });
  });
});

describe("クリア(規定人数をさばく)", () => {
  // 自動プレイ(終わらない置き場所の先頭を選ぶ)で見つけた、規定人数に達する記録。値は固定して持つ。
  const cases: [StageId, number, Op[], number, number][] = [
    ["line8", 1, [0, 2, 4, 6, 0, 2, 3, 2, 4, 5, 0, 2, 4, 6, 1, 6, 3], 15, 17],
    ["line5", 1, [0, 2, 4, 5, 0, 2, 3, 2, 4, 5, 0, 2, 4, 5, 1], 13, 15],
    ["line5", 3, [0, 2, 4, 5, 0, 2, 4, 5, 0, 2, 4, 5, 0, 1], 12, 14],
    ["ring6", 1, [0, 2, 4, 6, 0, 2, 3, 2, 4, 5, 1, 3, 6, 4, 0, 2, 1], 16, 17],
    ["ring6", 3, [0, 2, 4, 6, 0, 2, 4, 6, 0, 2, 4, 6, 0, 1, 3, 0, 5, 6, 2], 15, 19],
  ];
  for (const [stage, seed, record, served, turns] of cases) {
    it(`${stage} 種 ${seed}: 規定人数に達した手でだけクリアで終わる`, () => {
      const trail = play(seed, record, stage);
      const clearAt = STAGES[stage].clearAt as number;
      const last = trail.at(-1) as State;
      expect(last.ended).toEqual({ reason: "cleared" });
      expect(last.served).toBe(served);
      expect(last.turn).toBe(turns);
      // 途中は終わっておらず、規定人数に達していない
      for (const s of trail.slice(0, -1)) {
        expect(s.ended).toBeNull();
        expect(s.served).toBeLessThan(clearAt);
      }
      expect(last.served).toBeGreaterThanOrEqual(clearAt);
      expect(verifyRecord(seed, record, stage)).toMatchObject({
        ok: true,
        score: served,
        turns,
        endReason: "cleared",
      });
    });
  }

  it("規定人数ちょうどでも、超えて(同じ手で 2 人帰って)もクリアになる", () => {
    expect(play(3, [0, 2, 4, 5, 0, 2, 4, 5, 0, 2, 4, 5, 0, 1], "line5").at(-1)?.served).toBe(12);
    expect(play(1, [0, 2, 4, 5, 0, 2, 3, 2, 4, 5, 0, 2, 4, 5, 1], "line5").at(-1)?.served).toBe(13);
  });

  it("クリアのあとは、どの操作も無効", () => {
    const record: Op[] = [0, 2, 4, 5, 0, 2, 4, 5, 0, 2, 4, 5, 0, 1];
    const last = play(3, record, "line5").at(-1) as State;
    for (const op of [0, 3, "w", "t"] as Op[]) {
      const r = step(last, op);
      expect(r).toMatchObject({ valid: false, reason: "ended" });
      expect(r.state).toBe(last);
    }
    expect(verifyRecord(3, [...record, 0], "line5")).toEqual({
      ok: false,
      index: record.length,
      reason: "ended",
    });
  });

  it("待たせるで規定人数に達したときもクリア", () => {
    const stage: StageId = "line5";
    const state = withOccupants(stage, { 0: { kind: "student", turnsLeft: 1 } }, { served: 11 });
    const r = step(state, "w");
    expect(r.valid && r.state.served).toBe(12);
    expect(r.state.ended).toEqual({ reason: "cleared" });
    // 規定人数に届かない待たせるは終わらない
    const short = withOccupants(stage, { 0: { kind: "student", turnsLeft: 1 } }, { served: 10 });
    expect(step(short, "w").state.ended).toBeNull();
  });

  it("待たせるの使い切りは、規定人数に届いていなくても失敗(クリアにならない)", () => {
    const state = withOccupants("line5", {}, { waitsLeft: 1, served: 11 });
    expect(step(state, "w").state.ended).toEqual({ reason: "exhausted" });
  });

  it("スコアアタックには規定人数がなく、人数が増えても終わらない", () => {
    const state = withOccupants(
      undefined,
      { 0: { kind: "student", turnsLeft: 1 } },
      { served: 500 },
    );
    const r = step(state, 4);
    expect(r.state.served).toBe(501);
    expect(r.state.ended).toBeNull();
  });

  it("規定人数の手前では終わらない", () => {
    const state = withOccupants("line5", { 0: { kind: "student", turnsLeft: 1 } }, { served: 10 });
    const r = guide(state, 4);
    expect(r.state.served).toBe(11);
    expect(r.state.ended).toBeNull();
  });

  it("優先順位: 同じ案内で、規定人数に達するのと振り向かれるのが重なったら、振り向かれる(失敗)が先", () => {
    // 区画 0 の人は残り 1 で帰り(11 → 12 人)、区画 2 の人は残り 3 のまま。区画 1 に案内すると区画 2 と近接
    const state = withOccupants(
      "line5",
      { 0: { kind: "student", turnsLeft: 1 }, 2: worker() },
      { served: 11 },
    );
    const r = guide(state, 1);
    expect(r.valid).toBe(true);
    expect(r.state.served).toBe(12);
    expect(r.state.ended).toEqual({ reason: "turned", turnedSlot: 2 });
  });

  it("同じ状況で振り向かれなければ(離れた区画へ)クリア", () => {
    const state = withOccupants(
      "line5",
      { 0: { kind: "student", turnsLeft: 1 }, 2: worker() },
      { served: 11 },
    );
    expect(guide(state, 4).state.ended).toEqual({ reason: "cleared" });
  });

  it("時間切れの記録は、クリアの前なら通常どおり時間切れ", () => {
    expect(verifyRecord(1, [0, "t"], "ring6")).toMatchObject({ ok: true, endReason: "timeout" });
  });
});

describe("基準(1 列 8 区画)はスコアアタックと同じ結果(ゴールデン)", () => {
  it("規定人数に達するまで、全手で占有・受付・点数・ターンが一致する", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5000 }),
        fc.array(fc.oneof(fc.integer({ min: 0, max: 8 }), fc.constant<Op>("w")), { maxLength: 40 }),
        (seed, ops) => {
          const a = play(seed, ops);
          const b = play(seed, ops, "line8");
          for (let i = 0; i < a.length; i++) {
            const x = a[i] as State;
            const y = b[i] as State;
            if (y.ended?.reason === "cleared") break;
            expect(y.stage).toBe("line8");
            expect({ ...y, stage: undefined }).toEqual(x);
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("検証(verifyRecord)のステージ対応", () => {
  it("ステージを省くとスコアアタックとして再生する(これまでと同じ結果)", () => {
    expect(verifyRecord(1, [3, 4])).toEqual(verifyRecord(1, [3, 4], undefined));
    expect(verifyRecord(1, [3, 4])).toMatchObject({ ok: true, endReason: "turned" });
  });

  it("知らないステージは理由 bad-stage で拒否する(型は信用しない)", () => {
    for (const bad of ["line9", "", "score", "toString", "__proto__", null, 0, 5, true, {}, []]) {
      expect(verifyRecord(1, [0, "t"], bad)).toEqual({ ok: false, index: 0, reason: "bad-stage" });
    }
  });

  it("ステージ ID の拒否は、記録の中身より先(拒否の結果に入力が混ざらない)", () => {
    const r = verifyRecord(1, "secret-record", "secret-stage");
    expect(r).toEqual({ ok: false, index: 0, reason: "bad-stage" });
    expect(JSON.stringify(r)).not.toContain("secret");
  });

  it("ステージごとの範囲外・使用中・終わりに達しない記録を拒否する", () => {
    expect(verifyRecord(1, [6, "t"], "line5")).toEqual({
      ok: false,
      index: 0,
      reason: "out-of-range",
    });
    expect(verifyRecord(1, [7, "t"], "ring6")).toEqual({
      ok: false,
      index: 0,
      reason: "out-of-range",
    });
    expect(verifyRecord(1, [8, "t"], "line5")).toEqual({
      ok: false,
      index: 0,
      reason: "out-of-range",
    });
    expect(verifyRecord(1, [3, 3, "t"], "ring6")).toEqual({
      ok: false,
      index: 1,
      reason: "occupied",
    });
    expect(verifyRecord(1, [0, 2], "ring6")).toEqual({ ok: false, index: 2, reason: "not-ended" });
  });

  it("ステージの違う記録は、別の遊びとして再生される(円形でだけ終わる記録)", () => {
    expect(verifyRecord(1, [0, 5], "ring6")).toMatchObject({ ok: true, endReason: "turned" });
    expect(verifyRecord(1, [0, 5], "line5")).toEqual({ ok: false, index: 2, reason: "not-ended" });
  });

  it("入力を書き換えない", () => {
    const record = [0, 2, 4, 5, 0, 2, 4, 5, 0, 2, 4, 5, 0, 1];
    const copy = deepClone(record);
    verifyRecord(3, record, "line5");
    expect(record).toEqual(copy);
  });
});

describe("ステージごとの性質(fast-check)", () => {
  const stageArb = fc.constantFrom<StageId | undefined>(undefined, ...STAGE_IDS);
  const seedArb = fc.integer({ min: 0, max: 100000 });
  const opsArb = fc.array(
    fc.oneof(
      { weight: 10, arbitrary: fc.integer({ min: 0, max: 9 }) },
      { weight: 3, arbitrary: fc.constant<Op>("w") },
      { weight: 1, arbitrary: fc.constant<Op>("t") },
    ),
    { maxLength: 60 },
  );

  it("同じ種・同じステージ・同じ操作なら、何度やっても同じ経過になる", () => {
    fc.assert(
      fc.property(stageArb, seedArb, opsArb, (stage, seed, ops) => {
        expect(play(seed, ops, stage)).toEqual(play(seed, ops, stage));
      }),
      { numRuns: 300 },
    );
  });

  it("verifyRecord が通る記録は、play の最終状態と点数・ターン・終わりが一致する", () => {
    let accepted = 0;
    let cleared = 0;
    const prefsArb = fc.array(fc.nat(20), { minLength: 30, maxLength: 120 });
    fc.assert(
      fc.property(
        stageArb,
        seedArb,
        opsArb,
        prefsArb,
        fc.boolean(),
        (stage, seed, random, prefs, safe) => {
          const ops = safe ? safeRecord(seed, stage, prefs) : random;
          const r = verifyRecord(seed, ops, stage);
          if (!r.ok) return;
          accepted++;
          if (r.endReason === "cleared") cleared++;
          const last = play(seed, ops, stage).at(-1) as State;
          expect(r.state).toEqual(last);
          expect(r.score).toBe(last.served);
          expect(r.turns).toBe(last.turn);
          expect(r.endReason).toBe(last.ended?.reason);
        },
      ),
      { numRuns: 600 },
    );
    expect(accepted).toBeGreaterThan(30);
    expect(cleared).toBeGreaterThan(10);
  });

  it("使用中の区画へは案内できず、状態は変わらない。盤面の大きさは変わらない", () => {
    fc.assert(
      fc.property(stageArb, seedArb, opsArb, (stage, seed, ops) => {
        const def = stage === undefined ? SCORE_ATTACK : STAGES[stage];
        for (const s of play(seed, ops, stage)) {
          expect(s.occupancy).toHaveLength(def.placeCount);
          if (s.ended !== null) continue;
          s.occupancy.forEach((o, place) => {
            if (o === null) return;
            const r = guide(s, place);
            expect(r).toMatchObject({ valid: false, reason: "occupied" });
            expect(r.state).toBe(s);
          });
        }
      }),
      { numRuns: 200 },
    );
  });

  it("規定人数のあるステージは、クリアで終わったとき点数が規定人数以上で、その前は未満", () => {
    let cleared = 0;
    fc.assert(
      fc.property(
        stageArb,
        seedArb,
        fc.array(fc.nat(20), { minLength: 30, maxLength: 120 }),
        (stage, seed, prefs) => {
          const def = stage === undefined ? SCORE_ATTACK : STAGES[stage];
          const trail = play(seed, safeRecord(seed, stage, prefs), stage);
          for (const s of trail) {
            if (s.ended?.reason === "cleared") {
              cleared++;
              expect(def.clearAt).not.toBeNull();
              expect(s.served).toBeGreaterThanOrEqual(def.clearAt as number);
            } else if (s.ended === null && def.clearAt !== null) {
              expect(s.served).toBeLessThan(def.clearAt);
            }
          }
        },
      ),
      { numRuns: 400 },
    );
    expect(cleared).toBeGreaterThan(0);
  });

  it("近接は、どの盤面でも対称(案内の結果は、先に置いた側と後から置いた側で入れ替えても同じ判定)", () => {
    // 二人とも残りが 3 のサラリーマン。a に置いてから b に案内して終わるかは、b → a の順でも同じ
    fc.assert(
      fc.property(
        fc.constantFrom<StageId>(...STAGE_IDS),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        (stage, a, b) => {
          const n = STAGES[stage].slotCount;
          if (a >= n || b >= n || a === b) return;
          const one = guide(withOccupants(stage, { [a]: worker() }), b).state.ended !== null;
          const two = guide(withOccupants(stage, { [b]: worker() }), a).state.ended !== null;
          expect(one).toBe(two);
          expect(one).toBe(STAGES[stage].adjacency[a]?.includes(b));
        },
      ),
      { numRuns: 200 },
    );
  });
});
