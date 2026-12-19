import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  GREENHOUSE,
  VISITOR_CHANCE,
  VISITOR_KINDS,
  VISITOR_TURNS,
  guide,
  rand,
  type GuideResult,
  type Occupant,
  type State,
  type VisitorKind,
} from "./index";

function ok(result: GuideResult): State {
  if (!result.valid) throw new Error(`案内が無効: ${result.reason}`);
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

const left = (turnsLeft: number, kind: VisitorKind = "elder"): Occupant => ({ kind, turnsLeft });
const phone: Occupant = { kind: "phone", turnsLeft: null };
const scroll: Occupant = { kind: "scroll", turnsLeft: null };

describe("来訪者の型", () => {
  it("7種で、帰り方の数値は直書きの値と一致する", () => {
    expect([...VISITOR_KINDS]).toEqual([
      "student",
      "worker",
      "elder",
      "phone",
      "scroll",
      "hanami",
      "careful",
    ]);
    expect(VISITOR_TURNS).toEqual({
      student: 1,
      worker: 3,
      elder: 5,
      phone: null,
      scroll: null,
      hanami: 4,
      careful: 3,
    });
    expect(VISITOR_CHANCE).toEqual({
      student: null,
      worker: null,
      elder: null,
      phone: 0.35,
      scroll: 0.2,
      hanami: null,
      careful: null,
    });
  });

  it("確率型の人は、案内された区画で残りターンを持たない", () => {
    expect(ok(guide(build({}, "phone"), 3)).occupancy[3]).toEqual({
      kind: "phone",
      turnsLeft: null,
    });
    expect(ok(guide(build({}, "scroll"), 3)).occupancy[3]).toEqual({
      kind: "scroll",
      turnsLeft: null,
    });
    expect(ok(guide(build({}, "hanami"), 3)).occupancy[3]).toEqual({
      kind: "hanami",
      turnsLeft: 4,
    });
  });
});

describe("入れ違い", () => {
  it("あと1の隣は、左右どちらでも数えず、その人は帰って区画が空く", () => {
    const l = ok(guide(build({ 2: left(1) }, "worker"), 3));
    expect(l.ended).toBeNull();
    expect(l.occupancy[2]).toBeNull();
    const r = ok(guide(build({ 4: left(1) }, "worker"), 3));
    expect(r.ended).toBeNull();
    expect(r.occupancy[4]).toBeNull();
  });

  it("あと2の隣は即終了(境界は1と2)で、減算後は1になる", () => {
    const l = ok(guide(build({ 2: left(2) }, "worker"), 3));
    expect(l.ended).toEqual({ reason: "turned", turnedSlot: 2 });
    expect(l.occupancy[2]).toEqual({ kind: "elder", turnsLeft: 1 });
    const r = ok(guide(build({ 4: left(2) }, "worker"), 3));
    expect(r.ended).toEqual({ reason: "turned", turnedSlot: 4 });
  });

  it("あと1とあと3が両側にいれば、あと3の側が振り向く", () => {
    expect(ok(guide(build({ 2: left(1), 4: left(3) }, "worker"), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 4,
    });
    expect(ok(guide(build({ 2: left(3), 4: left(1) }, "worker"), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 2,
    });
  });

  it("あと1とあと1が両側にいれば、どちらも数えず終わらない", () => {
    const s = ok(guide(build({ 2: left(1), 4: left(1) }, "worker"), 3));
    expect(s.ended).toBeNull();
    expect(s.occupancy[2]).toBeNull();
    expect(s.occupancy[4]).toBeNull();
  });

  it("学生を案内した次のターンに隣へ案内しても、終わらない", () => {
    const first = ok(guide(build({}, "student"), 3));
    expect(first.occupancy[3]).toEqual({ kind: "student", turnsLeft: 1 });
    const second = ok(guide({ ...first, reception: { kind: "worker" } }, 4));
    expect(second.ended).toBeNull();
    expect(second.occupancy[3]).toBeNull();
    expect(second.occupancy[4]).toEqual({ kind: "worker", turnsLeft: 3 });
  });

  it("サラリーマンは、案内して2ターン後(あと1になった次の案内)から隣として数えない", () => {
    let s = ok(guide(build({}, "worker"), 3));
    s = ok(guide({ ...s, reception: { kind: "student" } }, 0));
    s = ok(guide({ ...s, reception: { kind: "student" } }, 7));
    expect(s.occupancy[3]).toEqual({ kind: "worker", turnsLeft: 1 });
    const next = ok(guide({ ...s, reception: { kind: "elder" } }, 4));
    expect(next.ended).toBeNull();
    expect(next.occupancy[3]).toBeNull();
  });
});

describe("お花見帰り同士", () => {
  it.each([4, 2, 1])("お花見帰りの隣(あと%i)へお花見帰りを案内しても、左右とも終わらない", (n) => {
    const hanami = (): Occupant => ({ kind: "hanami", turnsLeft: n });
    expect(ok(guide(build({ 2: hanami() }, "hanami"), 3)).ended).toBeNull();
    expect(ok(guide(build({ 4: hanami() }, "hanami"), 3)).ended).toBeNull();
  });

  it("3人並びでも終わらない", () => {
    let s = ok(guide(build({}, "hanami"), 2));
    s = ok(guide({ ...s, reception: { kind: "hanami" } }, 3));
    expect(s.ended).toBeNull();
    s = ok(guide({ ...s, reception: { kind: "hanami" } }, 4));
    expect(s.ended).toBeNull();
    expect(s.occupancy.slice(2, 5).map((o) => o?.kind)).toEqual(["hanami", "hanami", "hanami"]);
  });

  it("お花見帰りの隣へ別の種類を案内すると即終了", () => {
    const h: Occupant = { kind: "hanami", turnsLeft: 4 };
    for (const kind of ["student", "worker", "elder", "phone", "scroll"] as const) {
      expect(ok(guide(build({ 2: h }, kind), 3)).ended).toEqual({
        reason: "turned",
        turnedSlot: 2,
      });
    }
  });

  it("別の種類の隣へお花見帰りを案内すると即終了", () => {
    expect(ok(guide(build({ 2: left(3, "worker") }, "hanami"), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 2,
    });
    expect(ok(guide(build({ 4: left(5, "elder") }, "hanami"), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 4,
    });
  });
});

describe("神頼み", () => {
  // 判定値 rand(種, 0, 1000+区画)。区画2の値を Python の独立な再実装で作った。
  const slot2 = [
    { seed: 1, roll: 0.08936401107348502, phoneLeaves: true, scrollLeaves: true },
    { seed: 2, roll: 0.2908926939126104, phoneLeaves: true, scrollLeaves: false },
    { seed: 3, roll: 0.5736176914069802, phoneLeaves: false, scrollLeaves: false },
  ];

  it.each(slot2)("種 $seed(判定値 $roll): 電話中とスマホの当たり外れ", (c) => {
    expect(rand(c.seed, 0, 1002)).toBeCloseTo(c.roll, 12);
    for (const [person, leaves] of [
      [phone, c.phoneLeaves],
      [scroll, c.scrollLeaves],
    ] as const) {
      const s = ok(guide(build({ 2: person }, "student", c.seed), 3));
      if (leaves) {
        expect(s.ended).toBeNull();
        expect(s.occupancy[2]).toBeNull();
      } else {
        expect(s.ended).toEqual({ reason: "turned", turnedSlot: 2 });
        expect(s.occupancy[2]).toEqual(person);
      }
    }
  });

  it("右側の確率型の人にも同じ判定が効く(区画4は種 4・20・1)", () => {
    const cases = [
      { seed: 4, roll: 0.08215487189590931, phoneLeaves: true, scrollLeaves: true },
      { seed: 20, roll: 0.21908061439171433, phoneLeaves: true, scrollLeaves: false },
      { seed: 1, roll: 0.5187109468970448, phoneLeaves: false, scrollLeaves: false },
    ];
    for (const c of cases) {
      expect(rand(c.seed, 0, 1004)).toBeCloseTo(c.roll, 12);
      expect(ok(guide(build({ 4: phone }, "student", c.seed), 3)).ended === null).toBe(
        c.phoneLeaves,
      );
      expect(ok(guide(build({ 4: scroll }, "student", c.seed), 3)).ended === null).toBe(
        c.scrollLeaves,
      );
    }
  });

  it("終了した案内でも、全員の減算と確率判定をする", () => {
    // 区画2: あと3の人(即終了)、区画6: 電話中(種 20 のターン0の判定値 0.4638… で残る)、区画0: あと1
    const s = ok(guide(build({ 0: left(1), 2: left(3), 6: phone }, "worker", 20), 3));
    expect(s.ended).toEqual({ reason: "turned", turnedSlot: 2 });
    expect(s.occupancy[0]).toBeNull();
    expect(s.occupancy[2]).toEqual({ kind: "elder", turnsLeft: 2 });
    expect(s.occupancy[6]).toEqual(phone);
    // 種 2 のターン0の区画6の判定値は 0.337…(電話中は帰る側。終了していても帰る)
    const gone = ok(guide(build({ 2: left(3), 6: phone }, "worker", 2), 3));
    expect(gone.ended).toEqual({ reason: "turned", turnedSlot: 2 });
    expect(rand(2, 0, 1006)).toBeCloseTo(0.3372126277536154, 12);
    expect(gone.occupancy[6]).toBeNull();
  });
});

describe("乱数の割り当て", () => {
  it("別の区画に確率型を足しても、区画4の結果は変わらない(種 20)", () => {
    const base = ok(guide(build({ 4: phone }, "student", 20), 3));
    const more = ok(guide(build({ 4: phone, 6: scroll, 0: phone }, "student", 20), 3));
    expect(base.ended).toBeNull();
    expect(more.ended).toBeNull();
    expect(more.occupancy[4]).toBeNull();
    const stay = ok(guide(build({ 4: phone, 6: scroll, 0: phone }, "student", 1), 3));
    expect(stay.ended).toEqual({ reason: "turned", turnedSlot: 4 });
  });

  it("ターンが変わると判定値が変わる(種 4 の区画4: ターン0は帰り、ターン1は残る)", () => {
    expect(rand(4, 0, 1004)).toBeCloseTo(0.08215487189590931, 12);
    expect(rand(4, 1, 1004)).toBeCloseTo(0.35254026181064546, 12);
    expect(ok(guide(build({ 4: phone }, "student", 4, 0), 3)).ended).toBeNull();
    expect(ok(guide(build({ 4: phone }, "student", 4, 1), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 4,
    });
  });

  it("隣でない区画の確率型も、毎ターン判定される(種 3 の区画6: ターン5は帰り、ターン6は残る)", () => {
    const at5 = ok(guide(build({ 6: phone }, "student", 3, 5), 0));
    expect(at5.occupancy[6]).toBeNull();
    const at6 = ok(guide(build({ 6: phone }, "student", 3, 6), 0));
    expect(at6.occupancy[6]).toEqual(phone);
  });

  it("温室の確率型は 1008 で判定される(種 1 は帰り、種 2 は残る)", () => {
    expect(rand(1, 0, 1008)).toBeCloseTo(0.00956441625021398, 12);
    expect(rand(2, 0, 1008)).toBeCloseTo(0.7128421813249588, 12);
    expect(ok(guide(build({ [GREENHOUSE]: phone }, "student", 1), 0)).occupancy[8]).toBeNull();
    expect(ok(guide(build({ [GREENHOUSE]: phone }, "student", 2), 0)).occupancy[8]).toEqual(phone);
  });

  it("新しく案内された人は、そのターンには判定されない(種 1 の区画3は判定値が帰る側)", () => {
    expect(rand(1, 0, 1003)).toBeCloseTo(0.2387599570211023, 12);
    const s = ok(guide(build({}, "phone", 1), 3));
    expect(s.occupancy[3]).toEqual(phone);
  });

  it("同じ種・同じ占有・同じ操作なら、結果は深く等しい", () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer({ min: 0, max: 40 }), (seed, turn) => {
        const s = build({ 2: phone, 4: scroll, 6: left(3) }, "worker", seed, turn);
        expect(guide(s, 3)).toEqual(guide(s, 3));
      }),
    );
  });
});

describe("組み合わせの順序", () => {
  it("即終了の隣と神頼みの隣が両側にいれば、即終了の側が振り向く(神頼みが帰っても)", () => {
    // 種 20: 区画4の判定値は 0.219…(電話中は帰る側)、種 1: 区画4は 0.518…(残る側)
    for (const seed of [20, 1]) {
      expect(ok(guide(build({ 2: left(3), 4: phone }, "worker", seed), 3)).ended).toEqual({
        reason: "turned",
        turnedSlot: 2,
      });
    }
    for (const seed of [20, 1]) {
      // 左側を電話中にして右側を即終了にする(左優先で神頼みが選ばれないこと)
      expect(ok(guide(build({ 2: phone, 4: left(3) }, "worker", seed), 3)).ended).toEqual({
        reason: "turned",
        turnedSlot: 4,
      });
    }
  });

  it("神頼みの隣が両側にいて、両方残れば左優先、片方だけ残ればその人", () => {
    // 区画2=電話中(0.35)、区画4=スマホ(0.2)。値は Python の独立な再実装で作った。
    const pick = (seed: number) =>
      ok(guide(build({ 2: phone, 4: scroll }, "worker", seed), 3)).ended;
    expect(pick(3)).toEqual({ reason: "turned", turnedSlot: 2 }); // 2: 0.573… 4: 0.777…  両方残る
    expect(pick(4)).toEqual({ reason: "turned", turnedSlot: 2 }); // 2: 0.661… 4: 0.082…  左だけ残る
    expect(pick(1)).toEqual({ reason: "turned", turnedSlot: 4 }); // 2: 0.089… 4: 0.518…  右だけ残る
    expect(pick(13)).toBeNull(); // 両方帰る
  });

  it("あと1と確率型が両側にいれば、神頼みだけが判定される", () => {
    const stay = ok(guide(build({ 2: left(1), 4: phone }, "worker", 1), 3));
    expect(stay.ended).toEqual({ reason: "turned", turnedSlot: 4 });
    expect(stay.occupancy[2]).toBeNull();
    const leave = ok(guide(build({ 2: left(1), 4: phone }, "worker", 4), 3));
    expect(leave.ended).toBeNull();
    expect(leave.occupancy[4]).toBeNull();
  });

  it("お花見帰りを、お花見帰りとスマホの人の間へ案内すると、神頼みはスマホの人にだけかかる", () => {
    const hanami: Occupant = { kind: "hanami", turnsLeft: 4 };
    const stay = ok(guide(build({ 2: hanami, 4: scroll }, "hanami", 1), 3));
    expect(stay.ended).toEqual({ reason: "turned", turnedSlot: 4 }); // 区画4の判定値 0.518…(0.2 以上)
    const leave = ok(guide(build({ 2: hanami, 4: scroll }, "hanami", 4), 3));
    expect(leave.ended).toBeNull(); // 0.082…(0.2 未満)
    // 左右を入れ替えても同じ(区画2の判定値は種 1 で 0.089…、種 3 で 0.573…)
    expect(ok(guide(build({ 2: scroll, 4: hanami }, "hanami", 3), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 2,
    });
    expect(ok(guide(build({ 2: scroll, 4: hanami }, "hanami", 1), 3)).ended).toBeNull();
  });

  it("お花見帰りの隣に確率型でなく別の種類がいれば、その人が即終了", () => {
    const hanami: Occupant = { kind: "hanami", turnsLeft: 4 };
    expect(ok(guide(build({ 2: hanami, 4: left(3) }, "hanami", 1), 3)).ended).toEqual({
      reason: "turned",
      turnedSlot: 4,
    });
  });

  it("温室への案内は、区画7に確率型の人がいても神頼みを起こさない(種 1 の区画7は残る側)", () => {
    expect(rand(1, 0, 1007)).toBeCloseTo(0.5599291073158383, 12);
    const s = ok(guide(build({ 7: phone }, "student", 1), GREENHOUSE));
    expect(s.ended).toBeNull();
    expect(s.occupancy[7]).toEqual(phone);
    expect(ok(guide(build({ 7: left(3) }, "worker", 1), GREENHOUSE)).ended).toBeNull();
  });

  it("温室に入る人は、隣のあと1やお花見帰りの扱いに関わらず終わらない", () => {
    for (const kind of VISITOR_KINDS) {
      expect(ok(guide(build({ 7: left(3), 6: left(3) }, kind), GREENHOUSE)).ended).toBeNull();
    }
  });
});
