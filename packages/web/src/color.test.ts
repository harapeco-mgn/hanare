import { describe, expect, it } from "vitest";
import { hslOf, isBluish, isPurplishGray } from "./color";

describe("色の判定", () => {
  it("16進と rgba を HSL にする", () => {
    expect(hslOf("#ff0000")).toEqual({ h: 0, s: 1, l: 0.5 });
    expect(hslOf("#0000ff")?.h).toBeCloseTo(240);
    expect(hslOf("#00ff00")?.h).toBeCloseTo(120);
    expect(hslOf("#808080")).toEqual({ h: 0, s: 0, l: 128 / 255 });
    expect(hslOf("rgba(30, 22, 30, 0.6)")?.h).toBeCloseTo(300);
    expect(hslOf("rgb(1, 2, 3)")).not.toBeNull();
    expect(hslOf("red")).toBeNull();
  });

  it("青系は色相 190〜260 度で色づいているもの。灰色は問わない", () => {
    expect(isBluish("#4a7ab8")).toBe(true);
    expect(isBluish("#0000ff")).toBe(true);
    expect(isBluish("#ff0000")).toBe(false);
    expect(isBluish("#808080")).toBe(false);
    expect(isBluish("red")).toBe(false);
  });

  it("青系の境界は色相 190 度と 260 度の内側だけ(1 度外は含まない)", () => {
    // 彩度 1・明度 0.5 の純色(rgb)で、色相をちょうど 190/260 度付近に置く
    const rgbAt = (h: number): string => {
      const x = (1 - Math.abs(((h / 60) % 2) - 1)) * 255;
      const [r, g, b] =
        h < 60
          ? [255, x, 0]
          : h < 120
            ? [x, 255, 0]
            : h < 180
              ? [0, 255, x]
              : h < 240
                ? [0, x, 255]
                : h < 300
                  ? [x, 0, 255]
                  : [255, 0, x];
      return `rgb(${Math.round(r as number)}, ${Math.round(g as number)}, ${Math.round(b as number)})`;
    };
    expect(isBluish(rgbAt(191))).toBe(true);
    expect(isBluish(rgbAt(259))).toBe(true);
    expect(isBluish(rgbAt(189))).toBe(false);
    expect(isBluish(rgbAt(261))).toBe(false);
  });

  it("彩度が 0.08 未満の灰色は、色相が青でも青系にしない", () => {
    expect(isBluish("#707078")).toBe(false);
    expect(isBluish("#686880")).toBe(true);
  });

  it("紫がかった灰色は、色相 270〜330 度で彩度が低い。青や鮮やかな紫は違う", () => {
    expect(isPurplishGray("#6b4f6e")).toBe(true);
    expect(isPurplishGray("#1e161e")).toBe(true);
    expect(isPurplishGray("#4a7ab8")).toBe(false);
    expect(isPurplishGray("#8000ff")).toBe(false);
    expect(isPurplishGray("#808080")).toBe(false);
    expect(isPurplishGray("red")).toBe(false);
    // 青い灰色(色相 約 233 度)は紫がかった灰色に入れない
    expect(isPurplishGray("#6b6f8e")).toBe(false);
  });
});
