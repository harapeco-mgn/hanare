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

  it("紫がかった灰色は、色相 270〜330 度で彩度が低い。青や鮮やかな紫は違う", () => {
    expect(isPurplishGray("#6b4f6e")).toBe(true);
    expect(isPurplishGray("#1e161e")).toBe(true);
    expect(isPurplishGray("#4a7ab8")).toBe(false);
    expect(isPurplishGray("#8000ff")).toBe(false);
    expect(isPurplishGray("#808080")).toBe(false);
    expect(isPurplishGray("red")).toBe(false);
  });
});
