import { describe, expect, it } from "vitest";
import { collectSprites, colorCount, paletteUsage } from "./palette";
import { fromRows } from "./sprite";
import { sprites } from "./sprites";

/**
 * 色数の上限。2026-12-19 に全スプライト(59枚)の画素が実際に指す色を数えたところ 39 色
 * (パレットに載っていて使われていない色は 0)。決定(#48)により、これを上限として増やさない。
 * 色を足したいときは、既存の色を置き換えて総数を保つ。
 */
const MAX_COLORS = 39;

describe("パレットの集計", () => {
  it("入れ子の絵の集まりから絵だけを取り出す", () => {
    const a = fromRows(["1"], [null, "#111111"]);
    const b = fromRows(["1"], [null, "#222222"]);
    expect(collectSprites({ x: [a, { y: b }], z: 3, w: null })).toEqual([a, b]);
  });

  it("使用色ごとの画素数を数え、透明とパレットだけにある色は数えない", () => {
    const s = fromRows(["1.1", "21."], [null, "#111111", "#222222", "#333333"]);
    expect([...paletteUsage([s])]).toEqual([
      ["#111111", 3],
      ["#222222", 1],
    ]);
    expect(colorCount([s])).toBe(2);
  });

  it("全スプライトの使用色は、上限以下(AC-1)", () => {
    expect(colorCount(collectSprites(sprites))).toBeLessThanOrEqual(MAX_COLORS);
  });

  it("パレットに載せた色は、どれかの画素で使われている(使わない色を載せない)", () => {
    const all = collectSprites(sprites);
    const listed = new Set(all.flatMap((s) => s.palette.filter((c) => c !== null)));
    expect(listed.size).toBe(colorCount(all));
  });
});
