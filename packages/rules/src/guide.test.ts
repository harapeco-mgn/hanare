import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  GREENHOUSE,
  VISITOR_CHANCE,
  VISITOR_KINDS,
  VISITOR_TURNS,
  createInitialState,
  guide,
  play,
  type GuideResult,
  type Occupancy,
  type Occupant,
  type State,
  type VisitorKind,
} from "./index";

const SEED = 42;

function ok(result: GuideResult): State {
  if (!result.valid) throw new Error(`案内が無効: ${result.reason}`);
  return result.state;
}

function run(seed: number, ops: number[]): State {
  return ok({ valid: true, state: play(seed, ops).at(-1) as State });
}

/** サラリーマンを a、次にサラリーマンを b へ案内した状態(種は SEED。受付の種類は固定する)。 */
function twoWorkers(a: number, b: number, seed = SEED): State {
  const first = ok(guide({ ...createInitialState(seed), reception: { kind: "worker" } }, a));
  return ok(guide({ ...first, reception: { kind: "worker" } }, b));
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(deepClone) as T;
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepClone(v)])) as T;
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

describe("開始時の状態", () => {
  it("全区画と温室が空き、受付に1人、ターン0、終了していない", () => {
    const s = createInitialState(SEED);
    expect(s.occupancy).toHaveLength(9);
    expect(s.occupancy.every((o) => o === null)).toBe(true);
    expect(s.turn).toBe(0);
    expect(s.ended).toBeNull();
    expect(["student", "worker", "elder"]).toContain(s.reception.kind);
  });

  it("受付の来訪者は、開始時(ターン0)は序盤の3種が出る", () => {
    const kinds = new Set(
      Array.from({ length: 60 }, (_, seed) => createInitialState(seed).reception.kind),
    );
    expect(kinds).toEqual(new Set(["student", "worker", "elder"]));
  });
});

describe("案内の基本", () => {
  it("空きの区画に案内すると、使用中になりターンが進み、受付に次の人が来る", () => {
    const before = createInitialState(SEED);
    const after = ok(guide(before, 3));
    expect(after.occupancy[3]).toEqual({
      kind: before.reception.kind,
      turnsLeft: VISITOR_TURNS[before.reception.kind],
    });
    expect(after.turn).toBe(1);
    expect(after.reception).toEqual(play(SEED, [3])[1]?.reception);
    expect(after.ended).toBeNull();
  });

  it("使用中の区画への案内は無効で、状態を変えない", () => {
    const s = ok(guide(createInitialState(SEED), 3));
    const r = guide(s, 3);
    expect(r).toEqual({ valid: false, reason: "occupied", state: s });
  });

  it("使用中の温室への案内は無効", () => {
    const s = ok(guide(createInitialState(SEED), GREENHOUSE));
    const r = guide(s, GREENHOUSE);
    expect(r).toEqual({ valid: false, reason: "occupied", state: s });
  });

  it("範囲外や整数でない番号は無効", () => {
    const s = createInitialState(SEED);
    for (const bad of [-1, 9, 100, 1.5, Number.NaN, Infinity]) {
      expect(guide(s, bad)).toEqual({ valid: false, reason: "out-of-range", state: s });
    }
  });

  it("終了後の案内は無効", () => {
    const s = twoWorkers(3, 4);
    expect(s.ended).not.toBeNull();
    expect(guide(s, 0)).toEqual({ valid: false, reason: "ended", state: s });
  });
});

describe("隣り合い", () => {
  it("使用中の人の左右どちらでも、振り向かれて終わる", () => {
    expect(twoWorkers(3, 2).ended).toEqual({ reason: "turned", turnedSlot: 3 });
    expect(twoWorkers(3, 4).ended).toEqual({ reason: "turned", turnedSlot: 3 });
  });

  it("端の区画でも範囲外を見ずに判定できる", () => {
    expect(twoWorkers(0, 1).ended).toEqual({ reason: "turned", turnedSlot: 0 });
    expect(twoWorkers(7, 6).ended).toEqual({ reason: "turned", turnedSlot: 7 });
    expect(twoWorkers(1, 0).ended).toEqual({ reason: "turned", turnedSlot: 1 });
    expect(twoWorkers(6, 7).ended).toEqual({ reason: "turned", turnedSlot: 6 });
  });

  it("隣が空いていれば終わらない", () => {
    expect(twoWorkers(0, 2).ended).toBeNull();
    expect(twoWorkers(4, 6).ended).toBeNull();
  });

  it("両隣に人がいるとき、左側の人が振り向く", () => {
    const base = createInitialState(SEED);
    const occupancy = base.occupancy.map((o, i) =>
      i === 2 || i === 4 ? { kind: "elder" as const, turnsLeft: 5 } : o,
    );
    expect(ok(guide({ ...base, occupancy }, 3)).ended).toEqual({ reason: "turned", turnedSlot: 2 });
  });

  it("距離1は終わり、距離2以上は終わらない", () => {
    fc.assert(
      fc.property(
        fc.integer(),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 7 }),
        (seed, a, b) => {
          fc.pre(a !== b);
          const ended = twoWorkers(a, b, seed).ended;
          if (Math.abs(a - b) === 1) expect(ended).toEqual({ reason: "turned", turnedSlot: a });
          else expect(ended).toBeNull();
        },
      ),
    );
  });
});

describe("向かっている途中", () => {
  it("案内した直後の人も使用中として扱う", () => {
    expect(twoWorkers(3, 4).ended).toEqual({ reason: "turned", turnedSlot: 3 });
    expect(twoWorkers(3, 5).ended).toBeNull();
  });
});

describe("温室", () => {
  it("区画7の人がいても、温室へ案内して終わらない", () => {
    const s = run(SEED, [7, GREENHOUSE]);
    expect(s.ended).toBeNull();
    expect(s.occupancy[GREENHOUSE]).not.toBeNull();
  });

  it("温室の人は区画7の隣として数えない", () => {
    expect(run(SEED, [GREENHOUSE, 7]).ended).toBeNull();
  });

  it("温室への案内は終了を起こさない", () => {
    fc.assert(
      fc.property(
        fc.integer(),
        fc.array(fc.integer({ min: 0, max: 7 }), { maxLength: 6 }),
        (seed, ops) => {
          const trail = play(seed, ops);
          const before = trail.at(-1) as State;
          fc.pre(before.ended === null);
          expect(ok(guide(before, GREENHOUSE)).ended).toBeNull();
        },
      ),
    );
  });
});

describe("帰り", () => {
  it("学生は次の案内で、サラリーマンは3回後、ご隠居は5回後、お花見帰りは4回後に区画が空く", () => {
    // 受付は学生に固定し、区画0の人が帰るまでに何回案内したかを数える
    const leaves = (kind: "student" | "worker" | "elder" | "hanami") => {
      let s = ok(guide({ ...createInitialState(SEED), reception: { kind } }, 0));
      const places = [2, 4, 6, 8, 2, 4];
      for (const [i, place] of places.entries()) {
        s = ok(guide({ ...s, reception: { kind: "student" } }, place));
        if (s.occupancy[0] === null) return i + 1;
      }
      return -1;
    };
    expect(leaves("student")).toBe(1);
    expect(leaves("worker")).toBe(3);
    expect(leaves("elder")).toBe(5);
    expect(leaves("hanami")).toBe(4);
  });

  it("新しく案内された人は、そのターンでは減らない", () => {
    const s = ok(guide(createInitialState(SEED), 5));
    const kind = createInitialState(SEED).reception.kind;
    expect(s.occupancy[5]?.turnsLeft).toBe(VISITOR_TURNS[kind]);
  });
});

describe("再現性", () => {
  const anyOps = fc.array(
    fc.oneof(
      fc.integer({ min: 0, max: 8 }),
      fc.integer({ min: -5, max: 20 }),
      fc.double({ noNaN: false }),
    ),
    { maxLength: 30 },
  );

  it("同じ種と同じ操作の列なら、途中経過も最終状態も深く等しい", () => {
    fc.assert(
      fc.property(fc.integer(), anyOps, (seed, ops) => {
        expect(play(seed, ops)).toEqual(play(seed, ops));
      }),
    );
  });

  describe("入力を書き換えない", () => {
    const probes = [-1, 9, 100, 1.5, Number.NaN, Infinity, 0, 1, 2, 3, 4, 5, 6, 7, GREENHOUSE];

    it("途中のどの状態でも、guide を呼んだ後に入力の state が深く等しいまま", () => {
      fc.assert(
        fc.property(fc.integer(), anyOps, (seed, ops) => {
          const trail = play(seed, ops);
          const clones = trail.map((s) => deepClone(s));
          for (const s of trail) for (const op of probes) guide(s, op);
          expect(trail).toEqual(clones);
        }),
      );
    });

    it("凍結した状態を渡しても例外が出ず、結果も凍結なしと同じ", () => {
      fc.assert(
        fc.property(fc.integer(), anyOps, (seed, ops) => {
          const trail = play(seed, ops);
          const frozen = deepFreeze(trail.map((s) => deepClone(s)));
          for (const [i, s] of frozen.entries()) {
            for (const op of probes) {
              expect(guide(s, op)).toEqual(guide(trail[i] as State, op));
            }
          }
        }),
      );
    });

    it("有効な案内の結果は、入力と配列も占有者も参照を共有しない", () => {
      fc.assert(
        fc.property(fc.integer(), anyOps, (seed, ops) => {
          for (const s of play(seed, ops)) {
            for (const op of probes) {
              const r = guide(s, op);
              if (!r.valid) continue;
              expect(r.state).not.toBe(s);
              expect(r.state.occupancy).not.toBe(s.occupancy);
              expect(r.state.reception).not.toBe(s.reception);
              const before = new Set<unknown>(s.occupancy.filter((o) => o !== null));
              for (const o of r.state.occupancy) if (o !== null) expect(before.has(o)).toBe(false);
            }
          }
        }),
      );
    });

    it("play は受け取った操作の列を書き換えず、呼ぶたびに別の経過を返す", () => {
      fc.assert(
        fc.property(fc.integer(), anyOps, (seed, ops) => {
          const copy = [...ops];
          const a = play(seed, ops);
          const b = play(seed, ops);
          expect(ops).toEqual(copy);
          expect(a).not.toBe(b);
          expect(a[0]).not.toBe(b[0]);
          expect(a[0]?.occupancy).not.toBe(b[0]?.occupancy);
          const frozen = deepFreeze([...ops]);
          expect(play(seed, frozen)).toEqual(a);
        }),
      );
    });

    it("createInitialState は呼ぶたびに別の配列を返す", () => {
      const a = createInitialState(SEED);
      const b = createInitialState(SEED);
      expect(a).toEqual(b);
      expect(a.occupancy).not.toBe(b.occupancy);
      expect(a.reception).not.toBe(b.reception);
    });
  });

  it("置けない操作を挟んでも、経過の長さは操作の数+1", () => {
    expect(play(SEED, [3, 3, 99, 5])).toHaveLength(5);
  });

  it("種が違えば受付の来訪者の列が変わる", () => {
    const seq = (seed: number) => play(seed, [0, 2, 4, 6, 0, 2, 4, 6]).map((s) => s.reception.kind);
    expect(seq(1)).not.toEqual(seq(2));
  });

  it("占有の配列は常に9個", () => {
    fc.assert(
      fc.property(fc.integer(), anyOps, (seed, ops) => {
        const occ: Occupancy = (play(seed, ops).at(-1) as State).occupancy;
        expect(occ).toHaveLength(9);
      }),
    );
  });
});

describe("6種を含む不変条件", () => {
  const anyOps = fc.array(
    fc.oneof(
      fc.integer({ min: 0, max: 8 }),
      fc.integer({ min: -5, max: 20 }),
      fc.double({ noNaN: false }),
    ),
    { maxLength: 40 },
  );

  // 隣を避ける案内を多めに混ぜて、長く続く操作列も作る
  const longOps = fc.array(
    fc.oneof(
      { weight: 8, arbitrary: fc.constantFrom(0, 2, 4, 6, 8) },
      { weight: 1, arbitrary: fc.integer({ min: -2, max: 10 }) },
    ),
    { minLength: 10, maxLength: 40 },
  );

  const chanceArb: fc.Arbitrary<Occupant> = fc
    .constantFrom(...VISITOR_KINDS.filter((k) => VISITOR_CHANCE[k] !== null))
    .map((kind) => ({ kind, turnsLeft: null }));
  const turnsArb: fc.Arbitrary<Occupant> = fc
    .tuple(
      fc.constantFrom(...VISITOR_KINDS.filter((k) => VISITOR_CHANCE[k] === null)),
      fc.integer({ min: 1, max: 5 }),
    )
    .map(([kind, turnsLeft]) => ({ kind, turnsLeft }));
  const occupantArb: fc.Arbitrary<Occupant | null> = fc.oneof(
    fc.constant(null),
    chanceArb,
    turnsArb,
  );
  const stateArb: fc.Arbitrary<State> = fc.record({
    seed: fc.integer(),
    turn: fc.integer({ min: 0, max: 60 }),
    occupancy: fc.array(occupantArb, { minLength: 9, maxLength: 9 }),
    reception: fc.record({ kind: fc.constantFrom<VisitorKind>(...VISITOR_KINDS) }),
    ended: fc.constant(null),
    waitsLeft: fc.constant(3),
    guided: fc.integer({ min: 0, max: 60 }),
    served: fc.constant(0),
  });
  const placeArb = fc.oneof(fc.integer({ min: 0, max: 8 }), fc.integer({ min: -3, max: 12 }));

  it("操作列の生成範囲: 6種が現れ、終了するものとしないものの両方がある", () => {
    const samples = fc.sample(fc.tuple(fc.integer(), longOps), { numRuns: 300, seed: 7 });
    const kinds = new Set<VisitorKind>();
    let ended = 0;
    for (const [seed, ops] of samples) {
      const trail = play(seed, ops);
      for (const s of trail) for (const o of s.occupancy) if (o) kinds.add(o.kind);
      if (trail.at(-1)?.ended) ended++;
    }
    expect(kinds).toEqual(new Set(VISITOR_KINDS));
    expect(ended).toBeGreaterThan(20);
    expect(ended).toBeLessThan(300);
  });

  it("手組みの状態の生成範囲: 確率型の人が居て、案内の結果に終了も継続も出る", () => {
    const samples = fc.sample(fc.tuple(stateArb, placeArb), { numRuns: 400, seed: 11 });
    let valid = 0;
    let ended = 0;
    let withChance = 0;
    for (const [s, p] of samples) {
      if (s.occupancy.some((o) => o?.turnsLeft === null)) withChance++;
      const r = guide(s, p);
      if (r.valid) valid++;
      if (r.valid && r.state.ended) ended++;
    }
    expect(withChance).toBeGreaterThan(100);
    expect(valid).toBeGreaterThan(100);
    expect(ended).toBeGreaterThan(30);
    expect(ended).toBeLessThan(valid);
  });

  it("(a) 終了したら、振り向く区画に人が残っている(経過のすべての状態で)", () => {
    fc.assert(
      fc.property(fc.integer(), fc.oneof(anyOps, longOps), (seed, ops) => {
        for (const s of play(seed, ops)) {
          if (s.ended?.reason === "turned") expect(s.occupancy[s.ended.turnedSlot]).not.toBeNull();
        }
      }),
    );
    fc.assert(
      fc.property(stateArb, placeArb, (s, p) => {
        const r = guide(s, p);
        if (r.valid && r.state.ended?.reason === "turned") {
          expect(r.state.occupancy[r.state.ended.turnedSlot]).not.toBeNull();
          expect(r.state.ended.turnedSlot).toBeLessThan(8);
        }
      }),
    );
  });

  it("(b) 終了後の案内は、どの番号でも無効で状態を変えない", () => {
    fc.assert(
      fc.property(fc.integer(), anyOps, placeArb, (seed, ops, p) => {
        const last = play(seed, ops).at(-1) as State;
        fc.pre(last.ended !== null);
        expect(guide(last, p)).toEqual({ valid: false, reason: "ended", state: last });
      }),
    );
  });

  it("(c) 同じ種と操作なら、途中経過も最終状態も深く等しい(手組みの状態でも)", () => {
    fc.assert(
      fc.property(stateArb, placeArb, (s, p) => {
        expect(guide(s, p)).toEqual(guide(deepClone(s), p));
      }),
    );
  });

  it("(d) 手組みの状態を書き換えず、結果と参照を共有しない", () => {
    fc.assert(
      fc.property(stateArb, placeArb, (s, p) => {
        const frozen = deepFreeze(deepClone(s));
        const r = guide(frozen, p);
        expect(frozen).toEqual(s);
        if (r.valid) {
          const before = new Set<unknown>(frozen.occupancy.filter((o) => o !== null));
          for (const o of r.state.occupancy) if (o !== null) expect(before.has(o)).toBe(false);
        }
      }),
    );
  });

  it("帰った人以外の占有は、確率型の残りターンが null のまま、残りターン型は1ずつ減る(気を遣う人だけ据え置きもある)", () => {
    fc.assert(
      fc.property(stateArb, placeArb, (s, p) => {
        const r = guide(s, p);
        fc.pre(r.valid);
        r.state.occupancy.forEach((after, i) => {
          const before = s.occupancy[i] ?? null;
          if (i === p) return;
          if (after === null) return;
          expect(before).not.toBeNull();
          expect(after.kind).toBe((before as Occupant).kind);
          const was = (before as Occupant).turnsLeft;
          if (was !== null && after.kind === "careful") {
            // 2 つ先に人がいて残り 2 以上なら据え置き(詳しくは careful.test.ts)
            expect([was - 1, was]).toContain(after.turnsLeft);
            return;
          }
          expect(after.turnsLeft).toBe(was === null ? null : was - 1);
          expect(VISITOR_CHANCE[after.kind] === null).toBe(after.turnsLeft !== null);
        });
      }),
    );
  });
});
