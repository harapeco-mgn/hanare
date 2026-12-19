import { describe, expect, it } from "vitest";
import {
  createInitialState,
  guide,
  play,
  step,
  visitorAt,
  type GuideResult,
  type Occupant,
  type State,
  type VisitorKind,
} from "./index";

function ok(result: GuideResult): State {
  if (!result.valid) throw new Error(`操作が無効: ${result.reason}`);
  return result.state;
}

interface Extra {
  seed?: number;
  turn?: number;
  guided?: number;
  served?: number;
  waitsLeft?: number;
}

/** 占有を手で組む。placed のキーは区画の番号(温室は 8)。 */
function build(placed: Record<number, Occupant>, reception: VisitorKind, extra: Extra = {}): State {
  const occupancy = Array.from({ length: 9 }, (_, i) => placed[i] ?? null);
  return {
    seed: extra.seed ?? 1,
    turn: extra.turn ?? 0,
    occupancy,
    reception: { kind: reception },
    ended: null,
    waitsLeft: extra.waitsLeft ?? 3,
    guided: extra.guided ?? occupancy.filter((o) => o !== null).length + (extra.served ?? 0),
    served: extra.served ?? 0,
  };
}

const left = (turnsLeft: number, kind: VisitorKind = "worker"): Occupant => ({ kind, turnsLeft });
const phone: Occupant = { kind: "phone", turnsLeft: null };
const scroll: Occupant = { kind: "scroll", turnsLeft: null };

describe("初期状態", () => {
  it("待たせるは3回、案内した人数と点数は0、終わっていない", () => {
    const s = createInitialState(1);
    expect(s.waitsLeft).toBe(3);
    expect(s.guided).toBe(0);
    expect(s.served).toBe(0);
    expect(s.ended).toBeNull();
    expect(s.turn).toBe(0);
  });
});

describe("待たせる(1・2回目)", () => {
  it("ターンが進み、受付の人は同じまま、残りが 3→2→1 と減る", () => {
    const s0 = build({ 4: left(3) }, "elder", { turn: 5, guided: 2, served: 1 });
    const s1 = ok(step(s0, "w"));
    expect(s1).toEqual({
      seed: 1,
      turn: 6,
      occupancy: build({ 4: left(2) }, "elder").occupancy,
      reception: { kind: "elder" },
      ended: null,
      waitsLeft: 2,
      guided: 2,
      served: 1,
    });
    const s2 = ok(step(s1, "w"));
    expect(s2.waitsLeft).toBe(1);
    expect(s2.turn).toBe(7);
    expect(s2.occupancy[4]).toEqual({ kind: "worker", turnsLeft: 1 });
    expect(s2.reception).toEqual({ kind: "elder" });
    expect(s2.guided).toBe(2);
  });

  it("残りが1の学生は帰り、点数が1増える(同時に複数でも人数ぶん)", () => {
    const s0 = build({ 0: left(1, "student"), 2: left(1, "student"), 5: left(2) }, "worker");
    const s1 = ok(step(s0, "w"));
    expect(s1.occupancy[0]).toBeNull();
    expect(s1.occupancy[2]).toBeNull();
    expect(s1.occupancy[5]).toEqual({ kind: "worker", turnsLeft: 1 });
    expect(s1.served).toBe(2);
  });

  it("電話中の人: 種 108・ターン2・区画3 は 0.3494 で帰り、種 97 は 0.3513 で残る", () => {
    const leave = ok(step(build({ 3: phone }, "worker", { seed: 108, turn: 2 }), "w"));
    expect(leave.occupancy[3]).toBeNull();
    expect(leave.served).toBe(1);
    const stay = ok(step(build({ 3: phone }, "worker", { seed: 97, turn: 2 }), "w"));
    expect(stay.occupancy[3]).toEqual({ kind: "phone", turnsLeft: null });
    expect(stay.served).toBe(0);
  });

  it("電話中の人(温室): 種 8・ターン2 は 0.3430 で帰り、種 39 は 0.3501 で残る(番号は 1008)", () => {
    const leave = ok(step(build({ 8: phone }, "worker", { seed: 8, turn: 2 }), "w"));
    expect(leave.occupancy[8]).toBeNull();
    const stay = ok(step(build({ 8: phone }, "worker", { seed: 39, turn: 2 }), "w"));
    expect(stay.occupancy[8]).not.toBeNull();
  });

  it("スマホに夢中の人: 種 127・ターン0・区画5 は 0.19997 で帰り、種 158 は 0.20276 で残る", () => {
    const leave = ok(step(build({ 5: scroll }, "worker", { seed: 127 }), "w"));
    expect(leave.occupancy[5]).toBeNull();
    const stay = ok(step(build({ 5: scroll }, "worker", { seed: 158 }), "w"));
    expect(stay.occupancy[5]).not.toBeNull();
  });

  it("確率の判定には案内前のターンを使う(ターン+1 や -1 の値では判定しない)", () => {
    // 種 108: ターン2は 0.3494(帰る)、ターン3は 0.4041(残る)
    expect(ok(step(build({ 3: phone }, "worker", { seed: 108, turn: 2 }), "w")).served).toBe(1);
    // 種 97: ターン2は 0.3513(残る)、ターン1は 0.1873(帰る)
    expect(ok(step(build({ 3: phone }, "worker", { seed: 97, turn: 2 }), "w")).served).toBe(0);
  });

  it("確率の人が隣に残っても、待たせるでは終わらない", () => {
    const s = ok(step(build({ 3: phone, 4: left(3) }, "worker", { seed: 97, turn: 2 }), "w"));
    expect(s.occupancy[3]).not.toBeNull();
    expect(s.occupancy[4]).not.toBeNull();
    expect(s.ended).toBeNull();
  });

  it("置ける場面でも使える(終わったあと以外はいつでも)", () => {
    expect(step(createInitialState(1), "w").valid).toBe(true);
  });
});

describe("待たせる(使い切り)", () => {
  it("3回目は終わりになり、ターン・占有・点数・受付・案内した人数は動かない", () => {
    const before = build({ 2: left(3), 6: left(1, "student") }, "elder", {
      turn: 4,
      guided: 4,
      served: 2,
      waitsLeft: 1,
    });
    const after = ok(step(before, "w"));
    expect(after).toEqual({ ...before, waitsLeft: 0, ended: { reason: "exhausted" } });
  });

  it("案内を挟んでも通算で数える(案内→待たせる→案内→待たせる→待たせる)", () => {
    const trail = play(1, [0, "w", 5, "w", "w"]);
    expect(trail.map((s) => s.waitsLeft)).toEqual([3, 3, 2, 2, 1, 0]);
    const last = trail[5] as State;
    expect(last.ended).toEqual({ reason: "exhausted" });
    expect(last.turn).toBe(4);
    expect(last.guided).toBe(2);
    expect(last.served).toBe(1);
    expect(last.occupancy[5]).toEqual({ kind: "worker", turnsLeft: 2 });
    expect(last.occupancy[0]).toBeNull();
    expect(last).toEqual({ ...(trail[4] as State), waitsLeft: 0, ended: { reason: "exhausted" } });
  });

  it("終わったあとの待たせるは無効で、状態が変わらない", () => {
    const s = build({ 2: left(3) }, "elder", { waitsLeft: 1 });
    const ended = ok(step(s, "w"));
    expect(step(ended, "w")).toEqual({ valid: false, reason: "ended", state: ended });
  });
});

describe("時間切れ", () => {
  const cases: [string, State][] = [
    ["初期状態", createInitialState(1)],
    ["待たせるの後", ok(step(build({ 3: left(3) }, "worker", { turn: 1 }), "w"))],
    [
      "占有がある途中",
      build({ 1: left(2), 5: left(4, "elder") }, "student", { turn: 3, served: 1, waitsLeft: 2 }),
    ],
  ];
  for (const [name, s] of cases) {
    it(`${name}でも、時間切れで終わりになり、ほかは動かない`, () => {
      const after = ok(step(s, "t"));
      expect(after.ended).toEqual({ reason: "timeout" });
      expect(after).toEqual({ ...s, ended: { reason: "timeout" } });
    });
  }

  it("終わったあとの時間切れは無効", () => {
    const ended = ok(step(createInitialState(1), "t"));
    expect(step(ended, "t")).toEqual({ valid: false, reason: "ended", state: ended });
  });

  it("時間切れのあとは、案内も待たせるも無効", () => {
    const ended = ok(step(createInitialState(1), "t"));
    expect(guide(ended, 0).valid).toBe(false);
    expect(step(ended, 0).valid).toBe(false);
    expect(step(ended, "w").valid).toBe(false);
  });
});

describe("終わりの理由は3種", () => {
  it("隣り合いは turned(区画の番号つき)、使い切りは exhausted、時間切れは timeout", () => {
    const turned = ok(guide(build({ 3: left(3) }, "worker"), 4));
    expect(turned.ended).toEqual({ reason: "turned", turnedSlot: 3 });
    expect(turned.occupancy[3]).not.toBeNull();
    const exhausted = ok(step(build({}, "worker", { waitsLeft: 1 }), "w"));
    expect(exhausted.ended).toEqual({ reason: "exhausted" });
    const timeout = ok(step(build({}, "worker"), "t"));
    expect(timeout.ended).toEqual({ reason: "timeout" });
  });

  it("終わったあとは、どの操作も無効で状態が変わらない", () => {
    const ends = [
      ok(guide(build({ 3: left(3) }, "worker"), 4)),
      ok(step(build({}, "worker", { waitsLeft: 1 }), "w")),
      ok(step(build({}, "worker"), "t")),
    ];
    for (const s of ends) {
      for (const op of [0, 4, 8, -1, 9, "w", "t"] as const) {
        const r = step(s, op);
        expect(r.valid).toBe(false);
        expect(r.state).toBe(s);
      }
    }
  });
});

describe("置けない・形の違う操作", () => {
  it("範囲外・小数・文字列・使用中の区画は無効で、状態が変わらない", () => {
    const s = build({ 1: left(3) }, "worker");
    expect(step(s, 9)).toEqual({ valid: false, reason: "out-of-range", state: s });
    expect(step(s, -1).valid).toBe(false);
    expect(step(s, 1.5).valid).toBe(false);
    expect(step(s, Number.NaN).valid).toBe(false);
    expect(step(s, 1)).toEqual({ valid: false, reason: "occupied", state: s });
    expect(step(s, "x" as unknown as number)).toEqual({
      valid: false,
      reason: "bad-op",
      state: s,
    });
  });
});

describe("点数(摘み終えた人の数)", () => {
  it("学生を案内して次の案内で帰れば 1", () => {
    const s0 = build({}, "student");
    const s1 = ok(step(s0, 0));
    expect(s1.served).toBe(0);
    const s2 = ok(step({ ...s1, reception: { kind: "worker" } }, 4));
    expect(s2.served).toBe(1);
    expect(s2.guided).toBe(2);
  });

  it("同じ操作で複数人が帰れば、人数ぶん加算する", () => {
    const s0 = build({ 0: left(1, "student"), 2: left(1, "student"), 6: left(3) }, "elder");
    const s1 = ok(step(s0, 4));
    expect(s1.served).toBe(2);
    expect(s1.occupancy[6]).toEqual({ kind: "worker", turnsLeft: 2 });
  });

  it("神頼みが外れて終わる案内でも、同じ操作で帰った人は数える", () => {
    // 種 97・ターン2: 区画3の電話中の人は 0.3513 で残る。区画6の学生は帰る。
    const s0 = build({ 3: phone, 6: left(1, "student") }, "worker", { seed: 97, turn: 2 });
    const s1 = ok(guide(s0, 4));
    expect(s1.ended).toEqual({ reason: "turned", turnedSlot: 3 });
    expect(s1.served).toBe(1);
    expect(s1.occupancy[6]).toBeNull();
  });

  it("いる人・向かっている人は数えない。時間切れと使い切りでも動かない", () => {
    const s = build({ 1: left(3), 5: left(2) }, "elder", { waitsLeft: 1 });
    expect(s.served).toBe(0);
    expect(ok(step(s, "w")).served).toBe(0);
    expect(ok(step(s, "t")).served).toBe(0);
  });
});

describe("受付の人と先読み", () => {
  it("待たせるでは受付の人も案内した人数も変わらない", () => {
    const s0 = createInitialState(1);
    const s1 = ok(step(s0, "w"));
    expect(s1.reception).toEqual(s0.reception);
    expect(s1.guided).toBe(0);
    expect(s1.turn).toBe(1);
  });

  it("受付の人は案内した人数で決まる(待たせるを挟んでも n 人目が同じ)", () => {
    // 種 1 の n 人目(Python で独立に求めた値): worker worker worker worker elder student
    const kinds = ["worker", "worker", "worker", "worker", "elder", "student"];
    const without = play(1, [0, 2, 4, 6]);
    const withWaits = play(1, [0, "w", 2, "w", 4, 6]);
    for (const trail of [without, withWaits]) {
      const byGuided = new Map(trail.map((s) => [s.guided, s.reception.kind]));
      for (let n = 0; n < 5; n++) expect(byGuided.get(n)).toBe(kinds[n]);
    }
  });

  it("待たせるを使わなければ、案内した人数とターンは等しい(7/8、19/20 の境界も)", () => {
    // 種 1 の 18〜23 人目(ルール版 2): phone elder worker hanami hanami student
    expect(visitorAt(1, 19)).toEqual({ kind: "elder" });
    expect(visitorAt(1, 20)).toEqual({ kind: "worker" });
    expect(visitorAt(1, 21)).toEqual({ kind: "hanami" });
    const s = { ...createInitialState(1), guided: 19, turn: 19 };
    expect(ok(step({ ...s, reception: visitorAt(1, 19) }, 0)).reception).toEqual({
      kind: "worker",
    });
  });
});
