import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createInitialState,
  play,
  step,
  timeLimitMs,
  upcoming,
  visitorAt,
  type State,
} from "./index";

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe("次に来る3人", () => {
  it("種 1 の初期状態では、独立に求めた worker worker worker が並ぶ", () => {
    expect(upcoming(createInitialState(1))).toEqual([
      { kind: "worker" },
      { kind: "worker" },
      { kind: "worker" },
    ]);
  });

  it("案内の後は、1人目が受付に来て、2・3人目が繰り上がる", () => {
    // 種 1 の 0〜4 人目: worker worker worker worker elder
    const s0 = createInitialState(1);
    const s1 = play(1, [0])[1] as State;
    expect(s1.reception).toEqual(upcoming(s0)[0]);
    expect(upcoming(s1).slice(0, 2)).toEqual(upcoming(s0).slice(1));
    expect(upcoming(s1)).toEqual([{ kind: "worker" }, { kind: "worker" }, { kind: "elder" }]);
  });

  it("待たせるの後は変わらない", () => {
    const s0 = createInitialState(1);
    const s1 = step(s0, "w").state;
    expect(upcoming(s1)).toEqual(upcoming(s0));
  });

  it("終わったあとも長さ3で呼べる", () => {
    const ended = step(createInitialState(1), "t").state;
    expect(ended.ended).not.toBeNull();
    expect(upcoming(ended)).toHaveLength(3);
    expect(upcoming(ended)).toEqual(upcoming(createInitialState(1)));
  });

  it("序盤から中盤をまたぐときも段階は通し番号で決まる(種 1 の 19・20・21 人目)", () => {
    const s: State = { ...createInitialState(1), guided: 18, turn: 18 };
    expect(upcoming(s)).toEqual([{ kind: "elder" }, { kind: "worker" }, { kind: "scroll" }]);
  });

  it("入力を書き換えない", () => {
    const s = play(1, [0, "w", 5])[3] as State;
    const copy = deepClone(s);
    const r = upcoming(s);
    expect(s).toEqual(copy);
    expect(r).not.toBe(s.occupancy);
  });

  it("どの状態でも、通し番号+1〜+3 の来訪者と等しい", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100000 }),
        fc.integer({ min: 0, max: 60 }),
        (seed, g) => {
          const s: State = { ...createInitialState(seed), guided: g };
          expect(upcoming(s)).toEqual([
            visitorAt(seed, g + 1),
            visitorAt(seed, g + 2),
            visitorAt(seed, g + 3),
          ]);
        },
      ),
    );
  });
});

describe("制限時間の式", () => {
  it("直書きの値", () => {
    expect(timeLimitMs(0)).toBe(6000);
    expect(timeLimitMs(1)).toBe(5940);
    expect(timeLimitMs(58)).toBe(2520);
    expect(timeLimitMs(59)).toBe(2500);
    expect(timeLimitMs(100)).toBe(2500);
  });

  it("負の値は 6000 に丸める", () => {
    expect(timeLimitMs(-1)).toBe(6000);
    expect(timeLimitMs(-1000)).toBe(6000);
    expect(timeLimitMs(Number.NaN)).toBe(6000);
  });

  it("非常に大きい値でも 2500", () => {
    expect(timeLimitMs(Number.POSITIVE_INFINITY)).toBe(2500);
    expect(timeLimitMs(1e9)).toBe(2500);
  });

  it("単調非増加で、2500 以上 6000 以下", () => {
    fc.assert(
      fc.property(fc.integer({ min: -50, max: 500 }), (t) => {
        expect(timeLimitMs(t + 1)).toBeLessThanOrEqual(timeLimitMs(t));
        expect(timeLimitMs(t)).toBeGreaterThanOrEqual(2500);
        expect(timeLimitMs(t)).toBeLessThanOrEqual(6000);
      }),
    );
  });
});
