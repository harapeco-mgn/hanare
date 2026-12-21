import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { STAGES, STAGE_IDS, type StageId } from "@hanare/rules";
import {
  DEFAULT_LAYOUT,
  LAYOUTS,
  PERSON_FOOT,
  boxOf,
  centerX,
  centerY,
  hitSlot,
  layoutOf,
  scaleFor,
  type Box,
  type Layout,
} from "./layout";

function dist(layout: Layout, a: number, b: number): number {
  return Math.hypot(
    centerX(a, layout) - centerX(b, layout),
    centerY(a, layout) - centerY(b, layout),
  );
}

function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

describe("ステージごとの配置:近接の表との一致", () => {
  it("配置の区画の数は、STAGES の区画数 + 温室 1 つ", () => {
    for (const id of STAGE_IDS) {
      expect(LAYOUTS[id].boxes).toHaveLength(STAGES[id].placeCount);
      expect(LAYOUTS[id].laneX).toHaveLength(STAGES[id].placeCount);
    }
  });

  it("1 列 8 区画の配置は、従来の配置と同じ", () => {
    expect(LAYOUTS.line8).toBe(DEFAULT_LAYOUT);
    expect(LAYOUTS.line8.sceneW).toBe(320);
    expect(LAYOUTS.line8.sceneH).toBe(120);
    expect(boxOf(8)).toEqual({ x: 280, y: 48, w: 32, h: 48 });
  });

  for (const id of STAGE_IDS) {
    it(`${id}: 近接の表で隣り合う区画が、画面でも最も近い(隣り合わない区画より必ず近い)`, () => {
      const layout = LAYOUTS[id];
      const def = STAGES[id];
      for (let slot = 0; slot < def.slotCount; slot++) {
        const near = def.adjacency[slot] as readonly number[];
        const far = Array.from({ length: def.slotCount }, (_, k) => k).filter(
          (k) => k !== slot && !near.includes(k),
        );
        const farthestNear = Math.max(...near.map((k) => dist(layout, slot, k)));
        const nearestFar = Math.min(...far.map((k) => dist(layout, slot, k)));
        expect(farthestNear).toBeLessThan(nearestFar);
      }
    });

    it(`${id}: 温室は、どの区画からも「隣り合う区画どうしの距離」より離れている`, () => {
      const layout = LAYOUTS[id];
      const def = STAGES[id];
      let longest = 0;
      for (let a = 0; a < def.slotCount; a++)
        for (const b of def.adjacency[a] as readonly number[])
          longest = Math.max(longest, dist(layout, a, b));
      for (let slot = 0; slot < def.slotCount; slot++) {
        expect(dist(layout, slot, def.greenhouse)).toBeGreaterThan(longest);
      }
    });

    it(`${id}: 区画も温室も重ならず、絵の中に収まる`, () => {
      const layout = LAYOUTS[id];
      layout.boxes.forEach((a, i) => {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(layout.sceneW);
        expect(a.y + a.h).toBeLessThanOrEqual(layout.roadTop);
        layout.boxes.forEach((b, j) => {
          if (i < j) expect(overlap(a, b)).toBe(false);
        });
      });
      expect(layout.walkY + PERSON_FOOT).toBeGreaterThanOrEqual(layout.roadTop);
      expect(layout.exitY + PERSON_FOOT).toBeLessThan(layout.sceneH);
      expect(layout.walkY).toBeLessThan(layout.exitY);
    });
  }

  it("1 列のステージは、区画が同じ高さの横1列で、番号の順に右へ並ぶ", () => {
    for (const id of ["line8", "line5"] as StageId[]) {
      const layout = LAYOUTS[id];
      const n = STAGES[id].slotCount;
      for (let i = 0; i < n - 1; i++) {
        expect(boxOf(i, layout).y).toBe(boxOf(i + 1, layout).y);
        expect(boxOf(i, layout).x + 32).toBe(boxOf(i + 1, layout).x);
      }
      expect(boxOf(n, layout).x - (boxOf(n - 1, layout).x + 32)).toBe(16);
    }
    expect(LAYOUTS.line5.sceneW).toBe(224);
  });
});

describe("円形(ring6)の配置", () => {
  const layout = LAYOUTS.ring6;
  const ring = [0, 1, 2, 3, 4, 5];

  it("区画の中心は、番号の順に円環を一周する(重心のまわりの角度が単調)", () => {
    const cx = ring.reduce((s, p) => s + centerX(p, layout), 0) / 6;
    const cy = ring.reduce((s, p) => s + centerY(p, layout), 0) / 6;
    const angle = (p: number): number =>
      Math.atan2(centerY(p, layout) - cy, centerX(p, layout) - cx);
    // 画面は y が下向きなので、時計回りは角度が増える向き。
    let total = 0;
    for (let p = 0; p < 6; p++) {
      let d = angle((p + 1) % 6) - angle(p);
      while (d <= -Math.PI) d += 2 * Math.PI;
      while (d > Math.PI) d -= 2 * Math.PI;
      expect(d).toBeGreaterThan(0);
      total += d;
    }
    expect(total).toBeCloseTo(2 * Math.PI, 6);
  });

  it("端がつながる: 0 と 5、3 と 4 の中心は、どの非近接の組よりも近い", () => {
    const longestNear = Math.max(
      ...ring.flatMap((a) =>
        (STAGES.ring6.adjacency[a] as number[]).map((b) => dist(layout, a, b)),
      ),
    );
    expect(dist(layout, 0, 5)).toBeLessThanOrEqual(longestNear);
    expect(dist(layout, 3, 4)).toBeLessThanOrEqual(longestNear);
    expect(dist(layout, 0, 4)).toBeGreaterThan(longestNear);
    expect(dist(layout, 1, 4)).toBeGreaterThan(longestNear);
    expect(dist(layout, 2, 5)).toBeGreaterThan(longestNear);
  });

  it("円環の中心の通り道は、どの区画にも重ならない", () => {
    for (const path of layout.paths) {
      layout.boxes.forEach((b, i) => {
        if (path.w > 100) return; // 横の帯は、真ん中の段の区画の間(区画とは辺で接するだけ)
        expect(overlap(path, b), `path vs ${i}`).toBe(false);
      });
    }
  });

  it("温室は円環の外(右)に離れて置く", () => {
    const house = boxOf(6, layout);
    for (const p of ring) expect(house.x).toBeGreaterThan(boxOf(p, layout).x + 32);
  });
});

describe("押す範囲(ステージごと)", () => {
  for (const id of STAGE_IDS) {
    it(`${id}: 区画の中心を押すと、その区画`, () => {
      const layout = LAYOUTS[id];
      layout.boxes.forEach((_, p) => {
        expect(hitSlot(centerX(p, layout), centerY(p, layout), layout)).toBe(p);
      });
    });

    it(`${id}: 区画の絵の中は、どこを押しても、その区画(温室も)`, () => {
      const layout = LAYOUTS[id];
      layout.boxes.forEach((b, p) => {
        for (let dx = 0; dx < b.w; dx += 3) {
          for (let dy = 0; dy < b.h; dy += 3) {
            expect(hitSlot(b.x + dx + 0.5, b.y + dy + 0.5, layout), `${p} ${dx},${dy}`).toBe(p);
          }
        }
      });
    });

    it(`${id}: 押す範囲は区画の絵より広い(絵の面積以上を押せる)`, () => {
      const layout = LAYOUTS[id];
      const counts = layout.boxes.map(() => 0);
      for (let x = 0; x < layout.sceneW; x += 1) {
        for (let y = 0; y < layout.sceneH; y += 1) {
          const hit = hitSlot(x + 0.5, y + 0.5, layout);
          if (hit !== null) counts[hit] = (counts[hit] as number) + 1;
        }
      }
      layout.boxes.forEach((b, p) => {
        expect(counts[p] as number).toBeGreaterThanOrEqual(b.w * b.h);
      });
    });
  }

  it("ring6: 奥の区画の上と、手前の区画の下の縁(絵の外 4 ドット)も押せる", () => {
    const layout = LAYOUTS.ring6;
    const back = boxOf(0, layout);
    expect(hitSlot(centerX(0, layout), back.y - 4, layout)).toBeNull();
    // 外枠の上端は区画の上端。外枠の内側の縁は押せる
    expect(hitSlot(centerX(0, layout), back.y, layout)).toBe(0);
    const front = boxOf(4, layout);
    expect(hitSlot(centerX(4, layout), front.y + front.h - 0.1, layout)).toBe(4);
  });

  it("ring6: 区画の横の縁の外(8 ドット未満)も、その区画。8 ドット以上離れると押していない", () => {
    const layout = LAYOUTS.ring6;
    const left = boxOf(5, layout);
    const cy = centerY(5, layout);
    expect(hitSlot(left.x + 0.5, cy, layout)).toBe(5);
    const right = boxOf(2, layout);
    expect(hitSlot(right.x + right.w + 7.9, centerY(2, layout), layout)).toBe(2);
    expect(hitSlot(right.x + right.w + 8, centerY(2, layout), layout)).toBeNull();
  });

  it("ring6: 真ん中の広場の中心は、どの区画でもない", () => {
    const layout = LAYOUTS.ring6;
    const x = (centerX(0, layout) + centerX(1, layout)) / 2;
    const y = (centerY(0, layout) + centerY(4, layout)) / 2;
    expect(hitSlot(x, y, layout)).toBeNull();
  });

  it("ring6: 隣り合う区画の境でも、押した位置に最も近い中心の区画を返す", () => {
    const layout = LAYOUTS.ring6;
    // 奥の左と奥の右の間(通り道の幅の真ん中より左)
    const p = hitSlot(boxOf(0, layout).x + 32 + 2, centerY(0, layout), layout);
    expect(p).toBe(0);
    const q = hitSlot(boxOf(1, layout).x - 2, centerY(1, layout), layout);
    expect(q).toBe(1);
  });

  it("性質:押した区画は、領域内なら押した位置が区画の絵から 8 ドット以内、領域外なら null", () => {
    for (const id of STAGE_IDS) {
      const layout = LAYOUTS[id];
      fc.assert(
        fc.property(
          fc.double({ min: -20, max: 400, noNaN: true }),
          fc.double({ min: -20, max: 260, noNaN: true }),
          (x, y) => {
            const hit = hitSlot(x, y, layout);
            if (hit === null) return;
            const b = boxOf(hit, layout);
            expect(x).toBeGreaterThanOrEqual(b.x - 8);
            expect(x).toBeLessThan(b.x + b.w + 8);
            expect(y).toBeGreaterThanOrEqual(b.y - 8);
            expect(y).toBeLessThan(b.y + b.h + 8);
          },
        ),
      );
    }
  });

  it("layoutOf は ring6 以外に円環を作らず、円環は 6 区画だけ", () => {
    expect(layoutOf(STAGES.line5).paths).toEqual([]);
    expect(() => layoutOf({ ...STAGES.ring6, slotCount: 5 })).toThrow();
  });
});

describe("表示の倍率(ステージごと)", () => {
  it("横幅が狭い 1 列 5 区画は、同じ画面でも倍率が大きくなりうる", () => {
    expect(scaleFor(900, 1000, LAYOUTS.line5)).toBeGreaterThan(scaleFor(900, 1000, LAYOUTS.line8));
  });

  it("円形は背が高いので、高さが足りない画面では倍率が小さくなり、2 倍を下回らない", () => {
    expect(scaleFor(1600, 800, LAYOUTS.ring6)).toBeLessThan(scaleFor(1600, 800, LAYOUTS.line8));
    expect(scaleFor(360, 640, LAYOUTS.ring6)).toBe(2);
  });
});
