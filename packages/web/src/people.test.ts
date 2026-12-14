import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GREENHOUSE, type Occupancy, type Occupant } from "@hanare/rules";
import { Walkers, figuresAt } from "./people";
import { exitDurationMs, walkDurationMs } from "./walk";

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

  it("到着前に帰った人は、着いてから帰り道を歩き、歩き終えたら消える(順番が崩れない)", () => {
    const w = new Walkers();
    w.sync(occ({ 5: student }), 0);
    const arrive = walkDurationMs(5);
    const end = arrive + exitDurationMs(5);
    w.sync(occ({}), 500);
    expect(w.liveCount).toBe(0);
    expect(w.visible(arrive - 1)).toHaveLength(1);
    expect(w.visible(arrive)).toHaveLength(1);
    expect(w.visible(end - 1)).toHaveLength(1);
    expect(w.visible(end)).toHaveLength(0);
  });

  it("着いたあとに帰った人は、帰った時刻から帰り道を歩き、歩き終えたら消える", () => {
    const w = new Walkers();
    w.sync(occ({ 0: student }), 0);
    expect(w.visible(4999)).toHaveLength(1);
    w.sync(occ({}), 5000);
    const [p] = w.visible(5000);
    expect(p).toMatchObject({ leftMs: 5000 });
    expect(p?.exitMs).toBeCloseTo((344 / 120) * 1000, 6);
    expect(w.visible(5000 + 2866)).toHaveLength(1);
    expect(w.visible(5000 + 2867)).toHaveLength(0);
  });

  it("帰り道の所要を 0 にする(動きを減らす設定)と、これまでどおり開始の時刻に消える", () => {
    const w = new Walkers();
    w.sync(
      occ({ 0: student }),
      0,
      () => 0,
      () => 0,
    );
    w.sync(
      occ({}),
      5000,
      () => 0,
      () => 0,
    );
    expect(w.visible(5000)).toHaveLength(0);
    const v = new Walkers();
    v.sync(occ({ 5: student }), 0);
    v.sync(occ({}), 500, walkDurationMs, () => 0);
    expect(v.visible(walkDurationMs(5) - 1)).toHaveLength(1);
    expect(v.visible(walkDurationMs(5))).toHaveLength(0);
  });

  it("帰り道の途中で同じ区画へ次を案内しても、生きている人は1人で、着く時刻は新しい人のもの", () => {
    const w = new Walkers();
    w.sync(occ({ 7: student }), 0);
    w.sync(occ({}), 3000);
    w.sync(occ({ 7: worker }), 3200);
    expect(w.liveCount).toBe(1);
    expect(w.visible(3200)).toHaveLength(2);
    expect(w.arrivalAt(7)).toBeCloseTo(3200 + walkDurationMs(7), 6);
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

  it("性質: 占有の列をランダムに与えても、帰った人の数は延べの案内数以下で、生きている人は占有と一致", () => {
    const step = fc.record({
      mask: fc.array(fc.constantFrom(null, worker, student), { minLength: 9, maxLength: 9 }),
      dt: fc.integer({ min: 0, max: 3000 }),
    });
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        const w = new Walkers();
        let now = 0;
        let placed = 0;
        let prev: Occupancy = occ({});
        for (const s of steps) {
          now += s.dt;
          for (let i = 0; i < 9; i++) {
            if (s.mask[i] !== null && prev[i]?.kind !== s.mask[i]?.kind) placed++;
          }
          prev = s.mask;
          w.sync(s.mask, now);
          const left = w.visible(now).filter((p) => p.leftMs !== null).length;
          expect(left).toBeLessThanOrEqual(placed);
          expect(w.liveCount).toBe(s.mask.filter((o) => o !== null).length);
        }
      }),
      { numRuns: 100 },
    );
  }, 2000);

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

describe("帰り道の絵", () => {
  function leaver(slot: number, leftAt: number): Walkers {
    const w = new Walkers();
    w.sync(occ({ [slot]: worker }), 0);
    w.sync(occ({}), leftAt);
    return w;
  }
  const at = (w: Walkers, t: number) => figuresAt(w.visible(t), t, null)[0];

  it("区画の中から手前の道へ下り、右へ歩く。live は偽で、歩き2コマのどちらか", () => {
    const w = leaver(2, 5000);
    expect(at(w, 5000)).toMatchObject({ x: 72, y: 56, layer: "slot", look: "leave0", live: false });
    expect(at(w, 5000 + 150)?.look).toBe("leave1");
    // 絵の上端が 67 以下の間は区画の中(下りる 11 ドット = 91.67ms)
    expect(at(w, 5000 + 91)?.layer).toBe("slot");
    expect(at(w, 5000 + 93)?.layer).toBe("road");
    // 下りきる(32 ドット = 266.67ms)あとに 300ms 歩くと、36 ドット右
    const onRoad = at(w, 5000 + (32 / 120) * 1000 + 300);
    expect(onRoad?.layer).toBe("road");
    expect(onRoad?.y).toBe(88);
    expect(onRoad?.x).toBeCloseTo(72 + 36, 4);
  });

  it("着く前に帰る人は、着くまでは歩く人のままで、着いたら帰り道に入る", () => {
    const w = new Walkers();
    w.sync(occ({ 3: worker }), 0);
    w.sync(occ({}), 50);
    const arrive = walkDurationMs(3);
    expect(at(w, arrive - 1)?.look).toMatch(/^walk/);
    expect(at(w, arrive)).toMatchObject({ look: "leave0", x: 104, y: 56 });
  });

  it("reveal の姿は、帰り道の人には当たらない", () => {
    const w = leaver(3, 100);
    const t = walkDurationMs(3) + 50;
    const f = figuresAt(w.visible(t), t, { slot: 3, pose: "front" })[0];
    expect(f?.look).toMatch(/^leave/);
  });

  it("性質: 端数の時刻・刻み・区画 0〜8 でも、見えている帰り道の人の x は右端未満で、消えたときは経過が所要以上", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 8 }),
        fc.double({ min: 0, max: 5000, noNaN: true }),
        fc.double({ min: 5, max: 50, noNaN: true }),
        (slot, leftAt, stepMs) => {
          const w = leaver(slot, leftAt);
          const total = exitDurationMs(slot);
          const start = Math.max(walkDurationMs(slot), leftAt); // 着く前に帰る人は着いてから
          let vanished = false;
          for (let k = 0; k < Math.ceil(total / stepMs) + 3; k++) {
            const t = start + k * stepMs;
            const [f] = figuresAt(w.visible(t), t, null);
            if (f === undefined) {
              expect(t - start).toBeGreaterThanOrEqual(total);
              vanished = true;
              break;
            }
            expect(f.x).toBeLessThan(320);
            expect(t - start).toBeLessThan(total);
          }
          expect(vanished).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  }, 2000);

  it("性質: 所要のごく手前(1ulp 刻み)でも、見えている間の x は右端未満", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 8 }),
        fc.double({ min: 0, max: 100000, noNaN: true }),
        fc.integer({ min: 0, max: 40 }),
        (slot, leftAt, ulps) => {
          const w = leaver(slot, leftAt);
          let t = Math.max(walkDurationMs(slot), leftAt) + exitDurationMs(slot);
          for (let i = 0; i < ulps; i++) t -= Math.max(Number.EPSILON * Math.abs(t), 1e-12);
          const figs = figuresAt(w.visible(t), t, null);
          if (figs.length > 0) expect(figs[0]?.x).toBeLessThan(320);
        },
      ),
      { numRuns: 100 },
    );
  }, 2000);

  it("端数の時刻で、足し算では終わりと判定され引き算では所要に届かない組でも、見えている間は x が右端未満", () => {
    // 開始 + 所要 を丸めた値が、経過 = 時刻 - 開始 では所要に1ulp届かない組(別言語で探した)。
    const probes: [number, number, number][] = [
      [6, 43276.70679050533, 44543.373457172],
      [3, 59115.34350013039, 61182.01016679705],
      [0, 41617.99388943461, 44484.66055610128],
      [5, 89557.53946414917, 91090.8727974825],
    ];
    for (const [slot, leftAt, t] of probes) {
      const w = leaver(slot, leftAt);
      expect(t - leftAt).toBeLessThan(exitDurationMs(slot));
      const figs = figuresAt(w.visible(t), t, null);
      expect(figs).toHaveLength(1);
      expect(figs[0]?.x).toBeLessThan(320);
      expect(figs[0]?.x).toBeGreaterThan(319.9);
    }
  });
});
