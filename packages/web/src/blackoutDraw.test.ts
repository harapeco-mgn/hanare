import { describe, expect, it } from "vitest";
import { isBluish, isPurplishGray } from "./color";
import type { Painter, Point } from "./painter";
import { renderField, renderHud, renderScene } from "./scene";
import { Session } from "./session";
import { buildView, emptySlots } from "./view";

function recorder(): {
  painter: Painter;
  log: string[];
  polygons: { points: readonly Point[]; color: string }[];
} {
  const log: string[] = [];
  const polygons: { points: readonly Point[]; color: string }[] = [];
  const painter: Painter = {
    polygon: (points, color) => {
      log.push(`polygon ${color} ${JSON.stringify(points)}`);
      polygons.push({ points, color });
    },
    sprite: (_s, x, y) => log.push(`sprite ${x} ${y}`),
    text: (t, x, y) => log.push(`text ${t} ${x} ${y}`),
  };
  return { painter, log, polygons };
}

const rgba = /^rgba\((\d+), (\d+), (\d+), ([0-9.]+)\)$/;

describe("暗転の描画", () => {
  const view = buildView(new Session(3), 0.5);

  it("濃さ0のときは、濃さを渡さないときと同じ呼び出し列", () => {
    for (const draw of [renderScene, renderHud]) {
      const a = recorder();
      const b = recorder();
      draw(a.painter, view);
      draw(b.painter, view, 0);
      expect(b.log).toEqual(a.log);
    }
  });

  it("濃さが0より大きいとき、最後に全面を覆う半透明のポリゴンを1つだけ足す", () => {
    const cases = [
      [renderScene, 320, 120],
      [renderHud, 160, 72],
    ] as const;
    for (const [draw, w, h] of cases) {
      const a = recorder();
      const b = recorder();
      draw(a.painter, view);
      draw(b.painter, view, 0.3);
      expect(b.log.slice(0, -1)).toEqual(a.log);
      const veil = b.polygons[b.polygons.length - 1];
      expect(veil?.points).toEqual([
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ]);
      expect(veil?.color).toBe("rgba(30, 22, 30, 0.3)");
    }
  });

  it("色は青系でなく、盤面の状態では濃さの値以外が変わらない", () => {
    const colors = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const s = new Session(seed);
      s.place(seed % 8);
      const r = recorder();
      renderScene(r.painter, buildView(s, 1), 0.6);
      const color = r.polygons[r.polygons.length - 1]?.color ?? "";
      colors.add(color);
      const m = rgba.exec(color);
      expect(m).not.toBeNull();
      expect(Number(m?.[1])).toBeGreaterThanOrEqual(Number(m?.[3]));
    }
    expect([...colors]).toEqual(["rgba(30, 22, 30, 0.6)"]);
  });
});

describe("暗転の色の判定(AC-5)", () => {
  it("どの濃さでも、紫がかった灰色で、青系ではない", () => {
    const view = buildView(new Session(3), 0.5);
    for (const darkness of [0.05, 0.3, 0.6]) {
      const r = recorder();
      renderScene(r.painter, view, darkness);
      const color = r.polygons[r.polygons.length - 1]?.color ?? "";
      expect(isBluish(color)).toBe(false);
      expect(isPurplishGray(color)).toBe(true);
    }
  });
});

describe("人のいない花畑", () => {
  it("区画8つと温室を描き、人も頭上の表示も描かない", () => {
    const r = recorder();
    renderField(r.painter, emptySlots());
    expect(emptySlots()).toHaveLength(9);
    expect(r.log.some((l) => l.startsWith("text"))).toBe(false);
    expect(r.polygons.length).toBe(11); // 背景、道、9つの地面
  });
});
