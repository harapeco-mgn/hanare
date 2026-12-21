import { describe, expect, it } from "vitest";
import { STAGE_IDS } from "@hanare/rules";
import { LAYOUTS, boxOf, enterY, type Box } from "./layout";
import { Walkers, figuresAt } from "./people";
import { WALK_SPEED, exitDurationMs, exitPosition, walkDurationMs, walkPosition } from "./walk";

const PERSON = 32;

function personBox(x: number, y: number): Box {
  return { x, y, w: PERSON, h: PERSON };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

describe("ステージごとの歩き(見た目だけ)", () => {
  for (const id of STAGE_IDS) {
    const layout = LAYOUTS[id];
    layout.boxes.forEach((box, place) => {
      it(`${id}: 区画${place}へは、着くと立ち位置(区画の左端・上端 + 8)に止まる`, () => {
        const total = walkDurationMs(place, layout);
        const arrived = walkPosition(place, total, layout);
        expect(arrived.arrived).toBe(true);
        expect(arrived.x).toBe(box.x);
        expect(arrived.y).toBe(box.y + 8);
        const before = walkPosition(place, total - 1, layout);
        expect(before.arrived).toBe(false);
      });

      it(`${id}: 区画${place}への道すじは連続で、速さは歩きの速さ`, () => {
        const total = walkDurationMs(place, layout);
        let prev = walkPosition(place, 0, layout);
        expect(prev.x).toBe(0);
        expect(prev.y).toBe(layout.walkY);
        for (let t = 10; t <= total + 10; t += 10) {
          const now = walkPosition(place, t, layout);
          const moved = Math.abs(now.x - prev.x) + Math.abs(now.y - prev.y);
          expect(moved).toBeLessThanOrEqual((WALK_SPEED * 10) / 1000 + 1e-6);
          prev = now;
        }
      });

      it(`${id}: 区画${place}への道すじは、ほかの区画の絵に重ならない`, () => {
        const total = walkDurationMs(place, layout);
        for (let t = 0; t <= total; t += 20) {
          const p = walkPosition(place, t, layout);
          layout.boxes.forEach((other, k) => {
            if (k === place) return;
            // 道の上(区画より手前)にいる間は、区画の前を通るだけ。足元(+29)が区画の下端以下ならよい。
            if (p.y + 29 >= other.y + other.h) return;
            expect(overlaps(personBox(p.x, p.y), other), `${place} t=${t} vs ${k}`).toBe(false);
          });
        }
      });

      it(`${id}: 区画${place}からの帰りは、道を通って右へ出て、ほかの区画の絵に重ならない`, () => {
        const total = exitDurationMs(place, layout);
        const start = exitPosition(place, 0, layout);
        expect(start.x).toBe(box.x);
        expect(start.y).toBe(box.y + 8);
        expect(exitPosition(place, total, layout).done).toBe(true);
        expect(exitPosition(place, total - 1, layout).done).toBe(false);
        for (let t = 0; t < total; t += 20) {
          const p = exitPosition(place, t, layout);
          expect(p.x).toBeLessThan(layout.sceneW);
          layout.boxes.forEach((other, k) => {
            if (k === place) return;
            if (p.y + 29 >= other.y + other.h) return;
            expect(overlaps(personBox(p.x, p.y), other), `${place} t=${t} vs ${k}`).toBe(false);
          });
        }
      });
    });
  }

  it("1 列では、通り道が区画の真下なので、従来と同じ道すじ(横へ → 上へ)", () => {
    const layout = LAYOUTS.line8;
    const box = boxOf(3, layout);
    expect(walkDurationMs(3, layout)).toBe(((box.x + (79 - 56)) / WALK_SPEED) * 1000);
    expect(exitDurationMs(3, layout)).toBe(((88 - 56 + (320 - box.x)) / WALK_SPEED) * 1000);
  });

  it("ring6 は、真ん中の通り道を上って、区画へ横から入る(区画の真下からは入らない)", () => {
    const layout = LAYOUTS.ring6;
    const lane = layout.laneX[0] as number;
    expect(lane).not.toBe(boxOf(0, layout).x);
    // 区画 0(奥の左)へ: 通り道の位置まで道を進み、そこから上へ、最後に左へ。
    const across = lane / WALK_SPEED;
    const up = (layout.walkY - (boxOf(0, layout).y + 8)) / WALK_SPEED;
    const mid = walkPosition(0, (across + up / 2) * 1000, layout);
    expect(mid.x).toBeCloseTo(lane, 6);
    expect(mid.y).toBeLessThan(layout.walkY);
    const late = walkPosition(0, (across + up + 0.1) * 1000, layout);
    expect(late.y).toBeCloseTo(boxOf(0, layout).y + 8, 6);
    expect(late.x).toBeLessThan(lane);
    expect(late.onRoad).toBe(false);
  });

  it("ring6 の温室は、区画ではなく、真下の道から直接入る", () => {
    const layout = LAYOUTS.ring6;
    expect(layout.laneX[6]).toBe(boxOf(6, layout).x);
  });

  it("人の層: 道を歩く間は道、区画に足元が入ったら区画の絵の順", () => {
    for (const id of STAGE_IDS) {
      const layout = LAYOUTS[id];
      layout.boxes.forEach((_, place) => {
        const walkers = new Walkers();
        const occupancy = layout.boxes.map((__, k) =>
          k === place ? { kind: "salaryman" as const, turnsLeft: null } : null,
        );
        walkers.sync(
          occupancy as never,
          0,
          (s) => walkDurationMs(s, layout),
          (s) => exitDurationMs(s, layout),
        );
        const total = walkDurationMs(place, layout);
        for (let t = 0; t <= total; t += 20) {
          const f = figuresAt(walkers.visible(t), t, null, layout)[0];
          if (f === undefined) throw new Error("人がいない");
          expect(f.layer).toBe(f.y > enterY(place, layout) && t < total ? "road" : "slot");
        }
      });
    }
  });
});

describe("左へ歩く人は、進む向きを向く(絵を左右反転)", () => {
  const sample = (total: number): number[] =>
    Array.from({ length: 41 }, (_, i) => (total * i) / 40);

  for (const id of STAGE_IDS) {
    const layout = LAYOUTS[id];
    layout.boxes.forEach((box, place) => {
      const lane = layout.laneX[place] as number;
      // 入るときは通り道から区画へ、出るときは区画から通り道へ、横に歩く。
      const entersLeft = box.x < lane;
      const exitsLeft = box.x > lane;

      it(`${id}: 区画${place}へ入る人の反転は、区画が通り道の左にあるときの最後の横歩きだけ`, () => {
        const total = walkDurationMs(place, layout);
        const poses = sample(total).map((t) => walkPosition(place, t, layout));
        expect(poses.some((p) => p.flip)).toBe(entersLeft);
        // 着いたら右向きに戻る。
        expect(walkPosition(place, total, layout).flip).toBe(false);
        // 反転している間は、左へだけ進む。
        poses.forEach((p, i) => {
          const q = poses[i + 1];
          if (p.flip && q !== undefined) expect(q.x).toBeLessThanOrEqual(p.x);
        });
      });

      it(`${id}: 区画${place}から出る人の反転は、区画が通り道の右にあるときの最初の横歩きだけ`, () => {
        const total = exitDurationMs(place, layout);
        const poses = sample(total).map((t) => exitPosition(place, t, layout));
        expect(poses.some((p) => p.flip)).toBe(exitsLeft);
        expect(exitPosition(place, total, layout).flip).toBe(false);
        // 反転は最初の連続した区間だけ(道を右へ歩くころには戻っている)。
        const firstOff = poses.findIndex((p) => !p.flip);
        expect(poses.slice(firstOff).some((p) => p.flip)).toBe(false);
      });
    });
  }

  it("ring6: 左の区画(0・4・5)は入るとき、右の区画(1・2・3)は出るときだけ、左へ歩くので反転する", () => {
    const layout = LAYOUTS.ring6;
    const dur = (s: number): number => walkDurationMs(s, layout);
    const exit = (s: number): number => exitDurationMs(s, layout);
    const flipsOf = (place: number): { entering: boolean; leaving: boolean } => {
      const w = new Walkers();
      const occ = Array.from({ length: layout.boxes.length }, (_, i) =>
        i === place ? { kind: "worker" as const, turnsLeft: 3 } : null,
      );
      w.sync(occ, 0, dur, exit);
      const total = dur(place);
      const entering = sample(total).some((t) =>
        figuresAt(w.visible(t), t, null, layout).some((f) => f.flip === true),
      );
      w.sync(
        occ.map(() => null),
        total,
        dur,
        exit,
      );
      const leaving = sample(exit(place)).some((d) =>
        figuresAt(w.visible(total + d), total + d, null, layout).some((f) => f.flip === true),
      );
      return { entering, leaving };
    };
    for (const place of [0, 4, 5])
      expect(flipsOf(place), `区画${place}`).toEqual({ entering: true, leaving: false });
    for (const place of [1, 2, 3])
      expect(flipsOf(place), `区画${place}`).toEqual({ entering: false, leaving: true });
  });

  it("1 列の配置では、誰も反転しない(従来の見た目のまま)", () => {
    for (const id of ["line8", "line5"] as const) {
      const layout = LAYOUTS[id];
      layout.boxes.forEach((_, place) => {
        for (const t of sample(walkDurationMs(place, layout)))
          expect(walkPosition(place, t, layout).flip).toBe(false);
        for (const t of sample(exitDurationMs(place, layout)))
          expect(exitPosition(place, t, layout).flip).toBe(false);
      });
    }
  });
});
