import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GREENHOUSE, type Occupancy, type Occupant } from "@hanare/rules";
import { Walkers, figuresAt } from "./people";
import { walkDurationMs } from "./walk";

const worker: Occupant = { kind: "worker", turnsLeft: 3 };
const student: Occupant = { kind: "student", turnsLeft: 1 };

function occ(entries: Record<number, Occupant>): Occupancy {
  return Array.from({ length: 9 }, (_, i) => entries[i] ?? null);
}

describe("人の管理", () => {
  it("案内で占有が増えた区画に、人が1人増える", () => {
    const w = new Walkers();
    w.sync(occ({}), 0);
    expect(w.liveCount).toBe(0);
    w.sync(occ({ 2: worker }), 100);
    expect(w.liveCount).toBe(1);
    const [p] = w.visible(100);
    expect(p).toMatchObject({ slot: 2, kind: "worker", startMs: 100, leftMs: null });
    expect(p?.arriveMs).toBeCloseTo(100 + walkDurationMs(2), 6);
    // 同じ占有をもう一度見ても増えない
    w.sync(occ({ 2: worker }), 200);
    expect(w.liveCount).toBe(1);
  });

  it("着く時刻は、区画の遠さに応じる", () => {
    const w = new Walkers();
    w.sync(occ({ 0: worker, [GREENHOUSE]: student }), 0);
    expect(w.arrivalAt(0)).toBeCloseTo(walkDurationMs(0), 6);
    expect(w.arrivalAt(GREENHOUSE)).toBeCloseTo(walkDurationMs(GREENHOUSE), 6);
    expect(w.arrivalAt(3)).toBeNull();
  });

  it("到着前に帰った人は、着くまで見えて、着いたら消える(順番が崩れない)", () => {
    const w = new Walkers();
    w.sync(occ({ 5: student }), 0);
    const arrive = walkDurationMs(5);
    w.sync(occ({}), 500);
    expect(w.liveCount).toBe(0);
    expect(w.visible(arrive - 1)).toHaveLength(1);
    expect(w.visible(arrive)).toHaveLength(0);
  });

  it("着いたあとに帰った人は、帰った時刻に消える", () => {
    const w = new Walkers();
    w.sync(occ({ 0: student }), 0);
    expect(w.visible(4999)).toHaveLength(1);
    w.sync(occ({}), 5000);
    expect(w.visible(5000)).toHaveLength(0);
  });

  it("同じ区画へ連続で案内しても、到着は案内の順", () => {
    const w = new Walkers();
    w.sync(occ({ 6: student }), 0);
    w.sync(occ({}), 100); // 着く前に帰る
    w.sync(occ({ 6: worker }), 300);
    const [first, second] = w.visible(300);
    expect(first?.kind).toBe("student");
    expect(second?.kind).toBe("worker");
    expect(first?.arriveMs).toBeLessThan(second?.arriveMs ?? 0);
    expect(w.liveCount).toBe(1);
    expect(w.arrivalAt(6)).toBe(second?.arriveMs);
  });

  it("到着を省く(動きを減らす設定)と、その場に着いた扱い", () => {
    const w = new Walkers();
    w.sync(occ({ 4: worker }), 700, () => 0);
    expect(w.arrivalAt(4)).toBe(700);
  });

  it("リセットで空になる", () => {
    const w = new Walkers();
    w.sync(occ({ 4: worker }), 0);
    w.reset();
    expect(w.visible(0)).toEqual([]);
  });

  it("性質: ランダムな占有の列と時刻でも、生きている人は占有と一致し、1区画に1人まで", () => {
    const step = fc.record({
      mask: fc.array(fc.constantFrom(null, worker, student), { minLength: 9, maxLength: 9 }),
      dt: fc.integer({ min: 0, max: 3000 }),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        const w = new Walkers();
        let now = 0;
        for (const s of steps) {
          now += s.dt;
          w.sync(s.mask, now);
          expect(w.liveCount).toBe(s.mask.filter((o) => o !== null).length);
          for (let slot = 0; slot < 9; slot++) {
            const live = w.visible(now).filter((p) => p.slot === slot && p.leftMs === null);
            expect(live).toHaveLength(s.mask[slot] === null ? 0 : 1);
            if (s.mask[slot] !== null) expect(live[0]?.kind).toBe(s.mask[slot]?.kind);
          }
          // 同じ区画の人は、案内の順に着く
          for (let slot = 0; slot < 9; slot++) {
            const arr = w
              .visible(now)
              .filter((p) => p.slot === slot)
              .map((p) => p.arriveMs);
            expect(arr).toEqual([...arr].sort((a, b) => a - b));
          }
        }
      }),
    );
  });
});

describe("描く人の位置と姿", () => {
  it("歩いている間は道の上を2コマで進み、区画の入口で区画の中の絵の順に移る", () => {
    const w = new Walkers();
    w.sync(occ({ 2: worker }), 0);
    const at = (t: number) => figuresAt(w.visible(t), t, null)[0];
    expect(at(0)).toMatchObject({ x: 0, y: 79, layer: "road", look: "walk0", live: true });
    expect(at(150)?.look).toBe("walk1");
    expect(at(620)?.layer).toBe("road");
    // 区画2: 横 72 + 上へ 12 で絵の上端が 67 になる
    expect(at((84 / 120) * 1000 + 1)?.layer).toBe("slot");
    const done = at(walkDurationMs(2));
    expect(done).toMatchObject({ x: 72, y: 56, layer: "slot", look: "side" });
  });

  it("振り向く人だけが姿を変え、ほかの人は横向きのまま", () => {
    const w = new Walkers();
    w.sync(occ({ 0: worker, 4: student }), 0);
    const t = 10000;
    const figs = figuresAt(w.visible(t), t, { slot: 0, pose: "front" });
    expect(figs.find((f) => f.slot === 0)?.look).toBe("front");
    expect(figs.find((f) => f.slot === 4)?.look).toBe("side");
  });

  it("まだ着いていない人には、姿の指定が効かない", () => {
    const w = new Walkers();
    w.sync(occ({ 7: worker }), 0);
    const f = figuresAt(w.visible(100), 100, { slot: 7, pose: "front" })[0];
    expect(f?.look).toBe("walk0");
  });

  it("帰った人(着くまで歩いている)は live が偽で、姿の指定も効かない", () => {
    const w = new Walkers();
    w.sync(occ({ 3: worker }), 0);
    w.sync(occ({}), 50);
    const f = figuresAt(w.visible(60), 60, { slot: 3, pose: "front" })[0];
    expect(f?.live).toBe(false);
    const arrived = figuresAt(w.visible(walkDurationMs(3) - 0.5), walkDurationMs(3) - 0.5, {
      slot: 3,
      pose: "front",
    });
    expect(arrived[0]?.look).not.toBe("front");
  });
});
