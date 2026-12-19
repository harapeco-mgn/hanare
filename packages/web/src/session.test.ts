import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { step, upcoming, verifyRecord, type Op } from "@hanare/rules";
import { Session } from "./session";

/** 受付が最初にサラリーマンになる種を探す(手組みの前提を固定するため)。 */
function seedWhere(pred: (s: Session) => boolean): number {
  for (let seed = 0; seed < 500; seed++) if (pred(new Session(seed))) return seed;
  throw new Error("見つからない");
}

describe("セッション:案内と記録", () => {
  it("区画へ案内すると、状態と記録が更新される", () => {
    const s = new Session(1);
    expect(s.state.turn).toBe(0);
    expect(s.place(3)).toBe(true);
    expect(s.state.occupancy[3]).not.toBeNull();
    expect(s.state.turn).toBe(1);
    expect(s.record).toEqual([3]);
  });

  it("使用中の区画、範囲外、整数でない値は、状態にも記録にも触れない", () => {
    const s = new Session(1);
    s.place(3);
    const before = s.state;
    for (const bad of [3, -1, 9, 1.5, NaN, Infinity, 2 ** 32]) {
      expect(s.place(bad)).toBe(false);
    }
    expect(s.state).toBe(before);
    expect(s.record).toEqual([3]);
  });

  it("待たせるで記録に w が入り、3回目で終わる", () => {
    const s = new Session(1);
    expect(s.wait()).toBe(true);
    expect(s.wait()).toBe(true);
    expect(s.state.ended).toBeNull();
    expect(s.wait()).toBe(true);
    expect(s.state.ended).toEqual({ reason: "exhausted" });
    expect(s.record).toEqual(["w", "w", "w"]);
  });

  it("時間切れで終わり、記録は t で締まる", () => {
    const s = new Session(1);
    s.place(0);
    expect(s.timeout()).toBe(true);
    expect(s.state.ended).toEqual({ reason: "timeout" });
    expect(s.record).toEqual([0, "t"]);
  });

  it("終了後の案内・待たせる・時間切れは、何も変えない", () => {
    const s = new Session(1);
    s.timeout();
    const before = s.state;
    expect(s.place(0)).toBe(false);
    expect(s.wait()).toBe(false);
    expect(s.timeout()).toBe(false);
    expect(s.state).toBe(before);
    expect(s.record).toEqual(["t"]);
  });

  it("記録は複製を返す。外から書き換えても中身は変わらない", () => {
    const s = new Session(1);
    s.place(0);
    const copy = s.record as Op[];
    copy.push(5);
    copy[0] = 7;
    expect(s.record).toEqual([0]);
    expect(s.record).not.toBe(s.record);
  });

  it("種を覚えている", () => {
    expect(new Session(4242).seed).toBe(4242);
  });
});

describe("セッション:経過ターン", () => {
  it("案内直後は0、次の案内か待たせるで1ずつ増える", () => {
    const seed = seedWhere(
      (s) =>
        s.state.reception.kind === "worker" &&
        ["worker", "elder"].includes(upcoming(s.state)[0]?.kind ?? ""),
    );
    const s = new Session(seed);
    s.place(0);
    expect(s.elapsedAt(0)).toBe(0);
    expect(s.state.occupancy[0]?.turnsLeft).toBe(3);
    s.place(5);
    expect(s.elapsedAt(0)).toBe(1);
    expect(s.state.occupancy[0]?.turnsLeft).toBe(2);
    expect(s.elapsedAt(5)).toBe(0);
    s.wait();
    expect(s.elapsedAt(0)).toBe(2);
    expect(s.elapsedAt(5)).toBe(1);
  });

  it("空きの区画は null、帰った区画へ別の人を案内すると0から数え直す", () => {
    const seed = seedWhere((s) => s.state.reception.kind === "student");
    const s = new Session(seed);
    expect(s.elapsedAt(2)).toBeNull();
    s.place(2);
    expect(s.elapsedAt(2)).toBe(0);
    s.place(6); // 学生は1ターンで帰る
    expect(s.state.occupancy[2]).toBeNull();
    expect(s.elapsedAt(2)).toBeNull();
    s.place(2);
    expect(s.elapsedAt(2)).toBe(0);
  });

  it("範囲外の番号は null", () => {
    const s = new Session(1);
    expect(s.elapsedAt(-1)).toBeNull();
    expect(s.elapsedAt(99)).toBeNull();
  });

  it("終了後も値が残る", () => {
    const seed = seedWhere((s) => s.state.reception.kind === "worker");
    const s = new Session(seed);
    s.place(0);
    s.place(4);
    s.timeout();
    expect(s.elapsedAt(0)).toBe(1);
    expect(s.elapsedAt(4)).toBe(0);
  });
});

type Action = { t: "place"; slot: number } | { t: "wait" } | { t: "timeout" };

const actions = fc.array(
  fc.oneof(
    {
      weight: 12,
      arbitrary: fc.integer({ min: -2, max: 11 }).map((slot): Action => ({ t: "place", slot })),
    },
    { weight: 2, arbitrary: fc.constant<Action>({ t: "wait" }) },
    { weight: 1, arbitrary: fc.constant<Action>({ t: "timeout" }) },
  ),
  { maxLength: 60 },
);
const seeds = fc.integer({ min: 0, max: 2 ** 32 - 1 });

function run(seed: number, list: Action[]): Session {
  const s = new Session(seed);
  for (const a of list) {
    if (a.t === "place") s.place(a.slot);
    else if (a.t === "wait") s.wait();
    else s.timeout();
  }
  if (s.state.ended === null) s.timeout();
  return s;
}

describe("セッション:性質", () => {
  it("記録には有効な操作だけが入る(無効な押下は記録を増やさない)", () => {
    fc.assert(
      fc.property(seeds, actions, (seed, list) => {
        const s = new Session(seed);
        for (const a of list) {
          const before = s.record.length;
          const accepted =
            a.t === "place" ? s.place(a.slot) : a.t === "wait" ? s.wait() : s.timeout();
          expect(s.record.length).toBe(before + (accepted ? 1 : 0));
        }
        // 記録をそのまま遊び直すと、全部が有効
        const replay = verifyRecord(seed, [...s.record, ...(s.state.ended ? [] : ["t"])]);
        expect(replay.ok).toBe(true);
      }),
    );
  });

  it("終了までプレイした記録は、再生検証を通り、点数と終了理由が一致する", () => {
    fc.assert(
      fc.property(seeds, actions, (seed, list) => {
        const s = run(seed, list);
        const v = verifyRecord(seed, s.record);
        expect(v.ok).toBe(true);
        if (!v.ok) return;
        expect(v.score).toBe(s.state.served);
        expect(v.endReason).toBe(s.state.ended?.reason);
        if (s.state.ended?.reason === "timeout") expect(s.record.at(-1)).toBe("t");
      }),
    );
  });

  it("気を遣う人が出る長い遊びでも、記録の再生検証が画面側の最終状態と一致する", () => {
    let withCareful = 0;
    for (let seed = 0; seed < 60; seed++) {
      const s = new Session(seed);
      let sawCareful = false;
      // 終わらない置き場所の先頭へ案内し続け(無ければ待たせる)、30 手で時間切れにする
      for (let i = 0; i < 30 && s.state.ended === null; i++) {
        const free = Array.from({ length: 9 }, (_, p) => p).find((p) => {
          const r = step(s.state, p);
          return r.valid && r.state.ended === null;
        });
        if (free === undefined) s.wait();
        else s.place(free);
        if (s.state.occupancy.some((o) => o?.kind === "careful")) sawCareful = true;
      }
      if (s.state.ended === null) s.timeout();
      if (sawCareful) withCareful++;
      const v = verifyRecord(seed, s.record);
      expect(v.ok).toBe(true);
      if (v.ok) expect(v.state).toEqual(s.state);
    }
    expect(withCareful).toBeGreaterThan(10);
  });

  it("生成範囲:3種の終わり方と、範囲外の押下、使用中の押下がどれも標本に出る", () => {
    const sample = fc.sample(fc.tuple(seeds, actions), { numRuns: 400, seed: 20261207 });
    const reasons = new Set<string>();
    let outOfRange = 0;
    for (const [seed, list] of sample) {
      reasons.add(run(seed, list).state.ended?.reason ?? "none");
      outOfRange += list.filter((a) => a.t === "place" && (a.slot < 0 || a.slot > 8)).length;
    }
    expect([...reasons].sort()).toEqual(["exhausted", "timeout", "turned"]);
    expect(outOfRange).toBeGreaterThan(50);
    let occupiedTry = 0;
    for (const [seed, list] of sample) {
      const s = new Session(seed);
      for (const a of list) {
        if (a.t === "place" && s.state.occupancy[a.slot] != null) occupiedTry++;
        if (a.t === "place") s.place(a.slot);
        else if (a.t === "wait") s.wait();
        else s.timeout();
      }
    }
    expect(occupiedTry).toBeGreaterThan(20);
  });
});
