import { describe, expect, it } from "vitest";
import { buildFrame } from "./frame";
import { bubbleLook } from "./emphasis";
import { Game } from "./progress";
import { Session } from "./session";

function turnedSeed(): number {
  for (let seed = 0; seed < 5000; seed++) {
    const s = new Session(seed);
    s.place(0);
    s.place(1);
    if (s.state.ended?.reason === "turned") return seed;
  }
  throw new Error("見つからない");
}

describe("1コマぶんの表示データ", () => {
  it("遊び始める前は無い", () => {
    const g = new Game(() => 5);
    expect(buildFrame(g, null, 0, false)).toBeNull();
  });

  it("遊んでいる間は、人の位置と、押した区画のずれが出る", () => {
    const g = new Game(() => 5);
    g.start();
    g.place(2);
    const f = buildFrame(g, { slot: 2, kind: "sink", atMs: 1000 }, 1040, false);
    expect(f?.fx.figures).toHaveLength(1);
    expect(f?.fx.shifts).toEqual({ 2: { dx: 0, dy: 1 } });
    expect(f?.fx.bubble).toEqual({ dots: 0, scale: 1 });
    expect(buildFrame(g, { slot: 2, kind: "sink", atMs: 1000 }, 1040, true)?.fx.shifts).toEqual({
      2: { dx: 0, dy: 0 },
    });
    expect(buildFrame(g, null, 1040, false)?.fx.shifts).toEqual({});
  });

  it("隣り合いで終わると、振り向くまで turned は偽で、振り向いたら点が出る", () => {
    const g = new Game(() => turnedSeed());
    g.start();
    g.place(0, true);
    g.place(1, true);
    const before = buildFrame(g, null, 0, true);
    expect(before?.view.slots.some((s) => s.turned)).toBe(false);
    for (let i = 0; i < 10; i++) g.tick(25);
    const after = buildFrame(g, null, 0, true);
    expect(after?.view.slots[0]?.turned).toBe(true);
    expect(after?.fx.bubble).toEqual({ dots: 3, scale: 1 });
    // 押せない区画を押しても、記録は増えない(震えるだけ)
    const record = g.session?.record.length;
    expect(g.place(5)).toBe(false);
    expect(g.session?.record.length).toBe(record);
    expect(buildFrame(g, { slot: 5, kind: "shake", atMs: 0 }, 0, false)?.fx.shifts?.[5]).toEqual({
      dx: 1,
      dy: 0,
    });
  });

  it("吹き出しの強調は、動きの設定だけで決まる(判定には関わらない)", () => {
    const g = new Game(() => turnedSeed());
    g.start();
    g.place(0, true);
    g.place(1, true);
    for (let i = 0; i < 10; i++) g.tick(25);
    const still = buildFrame(g, null, 0, true);
    const moving = buildFrame(g, null, 0, false);
    expect(still?.fx.look).toEqual(bubbleLook(g.reveal.sinceTurnMs ?? -1, true));
    expect(moving?.fx.look).toEqual(bubbleLook(g.reveal.sinceTurnMs ?? -1, false));
    expect(still?.view).toEqual(moving?.view);
  });

  it("演出の設定を変えても、ルールの記録と結果は変わらない(AC-3)", () => {
    const run = (reduced: boolean): { record: unknown; ended: unknown } => {
      const g = new Game(() => turnedSeed());
      g.start();
      g.place(0, reduced);
      g.place(1, reduced);
      for (let i = 0; i < 40; i++) {
        g.tick(25);
        buildFrame(g, null, i * 25, reduced);
      }
      return { record: g.session?.record, ended: g.session?.state.ended };
    };
    const a = run(true);
    const b = run(false);
    expect(a.ended).toMatchObject({ reason: "turned" });
    expect(b).toEqual(a);
  });
});
