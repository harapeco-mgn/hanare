import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  GREENHOUSE,
  VISITOR_TURNS,
  createInitialState,
  guide,
  neighborsOf,
  play,
  type GuideResult,
  type Occupancy,
  type State,
} from "./index";

const SEED = 42;

function ok(result: GuideResult): State {
  if (!result.valid) throw new Error(`案内が無効: ${result.reason}`);
  return result.state;
}

function run(seed: number, ops: number[]): State {
  return ok({ valid: true, state: play(seed, ops).at(-1) as State });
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

  it("受付の来訪者は序盤の3種が出る", () => {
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
    const s = run(SEED, [3, 4]);
    expect(s.ended).not.toBeNull();
    expect(guide(s, 0)).toEqual({ valid: false, reason: "ended", state: s });
  });
});

describe("隣り合い", () => {
  it("使用中の人の左右どちらでも、振り向かれて終わる", () => {
    expect(run(SEED, [3, 2]).ended).toEqual({ turnedSlot: 3 });
    expect(run(SEED, [3, 4]).ended).toEqual({ turnedSlot: 3 });
  });

  it("端の区画でも範囲外を見ずに判定できる", () => {
    expect(run(SEED, [0, 1]).ended).toEqual({ turnedSlot: 0 });
    expect(run(SEED, [7, 6]).ended).toEqual({ turnedSlot: 7 });
    expect(run(SEED, [1, 0]).ended).toEqual({ turnedSlot: 1 });
    expect(run(SEED, [6, 7]).ended).toEqual({ turnedSlot: 6 });
  });

  it("隣が空いていれば終わらない", () => {
    expect(run(SEED, [0, 2, 4, 6]).ended).toBeNull();
  });

  it("両隣に人がいるとき、左側の人が振り向く", () => {
    const base = createInitialState(SEED);
    const occupancy = base.occupancy.map((o, i) =>
      i === 2 || i === 4 ? { kind: "elder" as const, turnsLeft: 5 } : o,
    );
    expect(ok(guide({ ...base, occupancy }, 3)).ended).toEqual({ turnedSlot: 2 });
  });

  it("距離1は終わり、距離2以上は終わらない", () => {
    fc.assert(
      fc.property(
        fc.integer(),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 7 }),
        (seed, a, b) => {
          fc.pre(a !== b);
          const ended = run(seed, [a, b]).ended;
          if (Math.abs(a - b) === 1) expect(ended).toEqual({ turnedSlot: a });
          else expect(ended).toBeNull();
        },
      ),
    );
  });
});

describe("向かっている途中", () => {
  it("案内した直後の人も使用中として扱う", () => {
    expect(run(SEED, [3, 4]).ended).toEqual({ turnedSlot: 3 });
    expect(run(SEED, [3, 5]).ended).toBeNull();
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
  it("案内ごとに残りターンが1減り、0 で区画が空く", () => {
    const trail = play(SEED, [0, 2, 4, 6, 0, 2, 4, 6]);
    const kinds = trail.map((s) => s.reception.kind);
    // 区画0に案内した人(最初の来訪者)を追う
    const first = kinds[0] as keyof typeof VISITOR_TURNS;
    const total = VISITOR_TURNS[first];
    for (let step = 0; step <= total; step++) {
      const occupant = trail[1 + step]?.occupancy[0];
      if (step < total) expect(occupant?.turnsLeft).toBe(total - step);
      else expect(occupant).toBeNull();
    }
  });

  it("学生は次の案内で、サラリーマンは3回後、ご隠居は5回後に区画が空く", () => {
    const leaves = (kind: "student" | "worker" | "elder") => {
      const seed = Array.from({ length: 200 }, (_, i) => i).find(
        (i) => createInitialState(i).reception.kind === kind,
      ) as number;
      let s = ok(guide(createInitialState(seed), 0));
      for (let n = 1; n <= 6; n++) {
        const next = [2, 4, 6, 8, 3, 5, 7, 1].find(
          (p) => s.occupancy[p] === null && neighborsOf(p, 1).every((q) => s.occupancy[q] === null),
        );
        if (next === undefined) throw new Error("置ける先がない");
        s = ok(guide(s, next));
        if (s.occupancy[0] === null) return n;
      }
      return -1;
    };
    expect(leaves("student")).toBe(1);
    expect(leaves("worker")).toBe(3);
    expect(leaves("elder")).toBe(5);
  });

  it("新しく案内された人は、そのターンでは減らない", () => {
    const s = ok(guide(createInitialState(SEED), 5));
    expect(s.occupancy[5]?.turnsLeft).toBe(VISITOR_TURNS[createInitialState(SEED).reception.kind]);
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

  it("入力を書き換えない", () => {
    fc.assert(
      fc.property(fc.integer(), anyOps, (seed, ops) => {
        const frozen = deepFreeze([...ops]);
        const initial = deepFreeze(createInitialState(seed));
        expect(() => play(seed, frozen)).not.toThrow();
        expect(() => guide(initial, ops[0] ?? 0)).not.toThrow();
      }),
    );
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
