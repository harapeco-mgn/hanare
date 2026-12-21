import { describe, expect, it } from "vitest";
import { VISITOR_KINDS } from "@hanare/rules";
import { Canvas, fromRows, mirror, toRgba, type Sprite } from "./sprite";
import { sprites } from "./sprites";

const all: [string, Sprite][] = [
  ...VISITOR_KINDS.map((k): [string, Sprite] => [`横向き ${k}`, sprites.side[k]]),
  ...VISITOR_KINDS.map((k): [string, Sprite] => [`正面 ${k}`, sprites.front[k]]),
  ...VISITOR_KINDS.flatMap((k): [string, Sprite][] => [
    [`歩き1コマ目 ${k}`, sprites.walk[k][0]],
    [`歩き2コマ目 ${k}`, sprites.walk[k][1]],
    [`肩をすくめた姿 ${k}`, sprites.shrug[k]],
  ]),
  ...VISITOR_KINDS.flatMap((k): [string, Sprite][] => [
    [`帰り1コマ目 ${k}`, sprites.leave[k][0]],
    [`帰り2コマ目 ${k}`, sprites.leave[k][1]],
  ]),
  ["吹き出し", sprites.bubble],
  ["吹き出しの土台", sprites.bubbleBase],
  ["チューリップ", sprites.flowers.tulip],
  ["たんぽぽ", sprites.flowers.dandelion],
  ["コスモス", sprites.flowers.cosmos],
  ["ひまわり", sprites.flowers.sunflower],
  ["手前の草", sprites.grass],
  ["温室", sprites.greenhouse],
  ["温室の手前", sprites.greenhouseFront],
  ["受付の台", sprites.counter],
];

describe("ドット絵", () => {
  it.each(all)("%s:寸法どおりの画素数で、パレットの範囲外の値が無い", (_name, s) => {
    expect(s.pixels).toHaveLength(s.width * s.height);
    for (const p of s.pixels) {
      expect(Number.isInteger(p)).toBe(true);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(s.palette.length);
    }
    expect(s.palette[0]).toBeNull();
    for (const color of s.palette.slice(1)) expect(color).toMatch(/^#[0-9a-f]{6}$/);
    expect(s.pixels.some((p) => p !== 0)).toBe(true);
  });

  it("人は32×32(横向き7種と正面7種)", () => {
    for (const k of VISITOR_KINDS) {
      expect([sprites.side[k].width, sprites.side[k].height]).toEqual([32, 32]);
      expect([sprites.front[k].width, sprites.front[k].height]).toEqual([32, 32]);
    }
  });

  it("来訪者7種の横向きの姿は、互いにピクセルが違う", () => {
    for (let i = 0; i < VISITOR_KINDS.length; i++) {
      for (let j = i + 1; j < VISITOR_KINDS.length; j++) {
        const a = sprites.side[VISITOR_KINDS[i] as (typeof VISITOR_KINDS)[number]];
        const b = sprites.side[VISITOR_KINDS[j] as (typeof VISITOR_KINDS)[number]];
        expect(a.pixels).not.toEqual(b.pixels);
      }
    }
  });

  it("気を遣う人の色は、ほかの来訪者がすでに使っている色だけ(パレットを増やさない)", () => {
    const others = new Set(
      VISITOR_KINDS.filter((k) => k !== "careful").flatMap((k) => sprites.side[k].palette),
    );
    for (const color of sprites.side.careful.palette) expect(others).toContain(color);
    for (const s of [...sprites.leave.careful, sprites.front.careful, ...sprites.walk.careful]) {
      expect(s.palette.slice(0, 13)).toEqual(sprites.side.careful.palette);
    }
  });

  it("正面の姿は、横向きと違う", () => {
    for (const k of VISITOR_KINDS)
      expect(sprites.front[k].pixels).not.toEqual(sprites.side[k].pixels);
  });

  it("花4種と、温室と、受付の台とかごがある。温室は32×48", () => {
    expect(new Set(Object.values(sprites.flowers).map((f) => f.pixels.join())).size).toBe(4);
    expect([sprites.greenhouse.width, sprites.greenhouse.height]).toEqual([32, 48]);
    expect(sprites.counter.width).toBeGreaterThan(32);
  });

  it("足元の高さには、手前の草が人の下半分を隠すだけの背丈がある", () => {
    expect(sprites.grass.width).toBe(32);
    // 草のいちばん上の行は、どの列でも途切れず、下の端まで草が続く
    for (let x = 0; x < 32; x++) {
      expect(sprites.grass.pixels[13 * 32 + x]).not.toBe(0);
    }
  });
});

const lowestRow = (s: Sprite): number => {
  let last = -1;
  s.pixels.forEach((p, i) => {
    if (p !== 0) last = i;
  });
  return Math.floor(last / s.width);
};
const FOOT_ROWS = (s: Sprite): number[] => s.pixels.slice(28 * 32, 29 * 32);

describe("歩きと肩をすくめた姿", () => {
  it("来訪者7種ぶん、右向き32×32の歩き2コマと、肩をすくめた1コマがある", () => {
    expect(VISITOR_KINDS).toHaveLength(7);
    for (const k of VISITOR_KINDS) {
      expect(sprites.walk[k]).toHaveLength(2);
      for (const s of [...sprites.walk[k], sprites.shrug[k]]) {
        expect([s.width, s.height]).toEqual([32, 32]);
        expect(s.palette).toEqual(sprites.side[k].palette);
      }
    }
  });

  it("歩きの2コマは、足の形が互いに違い、立ち姿とも違う", () => {
    for (const k of VISITOR_KINDS) {
      const [a, b] = sprites.walk[k];
      expect(FOOT_ROWS(a)).not.toEqual(FOOT_ROWS(b));
      expect(FOOT_ROWS(a)).not.toEqual(FOOT_ROWS(sprites.side[k]));
      expect(FOOT_ROWS(b)).not.toEqual(FOOT_ROWS(sprites.side[k]));
    }
  });

  it("歩きも、肩をすくめた姿も、立ち姿より低くならない(しゃがまない)", () => {
    for (const k of VISITOR_KINDS) {
      const base = lowestRow(sprites.side[k]);
      for (const s of [...sprites.walk[k], sprites.shrug[k]]) expect(lowestRow(s)).toBe(base);
    }
  });

  it("肩をすくめた姿は、横向きの立ち姿と違い、頭の上の端は1ドット下がっている", () => {
    const top = (s: Sprite): number => Math.floor(s.pixels.findIndex((p) => p !== 0) / 32);
    for (const k of VISITOR_KINDS) {
      expect(sprites.shrug[k].pixels).not.toEqual(sprites.side[k].pixels);
      expect(top(sprites.shrug[k])).toBe(top(sprites.side[k]) + 1);
    }
  });

  it("吹き出しの土台は、完成形から点の2×3だけが無い", () => {
    const diff = sprites.bubble.pixels
      .map((p, i) => (p === sprites.bubbleBase.pixels[i] ? -1 : i))
      .filter((i) => i >= 0);
    expect(diff).toHaveLength(12);
    for (const i of diff) expect(sprites.bubbleBase.pixels[i]).toBe(1);
  });
});

// 花束の色は花4種の色と茎の緑だけ。人のパレット(13色)の末尾に足す。
const BOUQUET_COLORS = ["#4f8a3f", "#d94a4a", "#f2d13a", "#e88ab4", "#f0a82a"];
const PERSON_COLORS = 13;
const bouquetPixels = (s: Sprite): { x: number; y: number }[] =>
  s.pixels.flatMap((p, i) => (p >= PERSON_COLORS ? [{ x: i % 32, y: Math.floor(i / 32) }] : []));
const topRow = (s: Sprite): number => Math.floor(s.pixels.findIndex((p) => p !== 0) / 32);

describe("花束を抱えて帰る姿", () => {
  it("来訪者7種ぶん、32×32の2コマがあり、パレットは横向きと同じ並びで末尾に花束の色が足される", () => {
    for (const k of VISITOR_KINDS) {
      expect(sprites.leave[k]).toHaveLength(2);
      for (const s of sprites.leave[k]) {
        expect([s.width, s.height]).toEqual([32, 32]);
        expect(s.palette.slice(0, PERSON_COLORS)).toEqual(sprites.side[k].palette);
        expect(s.palette.slice(PERSON_COLORS)).toEqual(
          sprites.leave[VISITOR_KINDS[0] as (typeof VISITOR_KINDS)[number]][0].palette.slice(
            PERSON_COLORS,
          ),
        );
        for (const c of s.palette.slice(PERSON_COLORS)) expect(BOUQUET_COLORS).toContain(c);
      }
    }
  });

  it("花束の色に、青系(B が R と G の両方を上回る色)がない", () => {
    for (const c of sprites.leave.student[0].palette.slice(PERSON_COLORS)) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt((c ?? "#000000").slice(i, i + 2), 16));
      expect(b !== undefined && r !== undefined && g !== undefined && b > r && b > g).toBe(false);
    }
  });

  it("花束の画素が12以上あり、胴より右(前)・頭より下・足元より上にある", () => {
    for (const k of VISITOR_KINDS) {
      for (const s of sprites.leave[k]) {
        const b = bouquetPixels(s);
        expect(b.length).toBeGreaterThanOrEqual(12);
        expect(Math.min(...b.map((p) => p.x))).toBeGreaterThanOrEqual(19);
        expect(Math.min(...b.map((p) => p.y))).toBeGreaterThanOrEqual(13);
        expect(Math.max(...b.map((p) => p.y))).toBeLessThan(22);
      }
    }
  });

  it("かごとはさみの色(横向きの 4・5・6 番)の画素がない", () => {
    for (const k of VISITOR_KINDS) {
      for (const s of sprites.leave[k]) {
        for (const p of s.pixels) expect([4, 5, 6]).not.toContain(p);
      }
    }
  });

  it("足元の最下行は立ち姿と同じで、頭の最上行は立ち姿より下がらない", () => {
    for (const k of VISITOR_KINDS) {
      for (const s of sprites.leave[k]) {
        expect(lowestRow(s)).toBe(lowestRow(sprites.side[k]));
        expect(topRow(s)).toBeLessThanOrEqual(topRow(sprites.side[k]));
      }
    }
  });

  it("2コマは足の形が違い、立ち姿とも違う。6種は互いに違う", () => {
    for (const k of VISITOR_KINDS) {
      const [a, b] = sprites.leave[k];
      expect(FOOT_ROWS(a)).not.toEqual(FOOT_ROWS(b));
      expect(FOOT_ROWS(a)).not.toEqual(FOOT_ROWS(sprites.side[k]));
      expect(FOOT_ROWS(b)).not.toEqual(FOOT_ROWS(sprites.side[k]));
    }
    const keys = VISITOR_KINDS.map((k) =>
      JSON.stringify([sprites.leave[k][0].pixels, sprites.leave[k][0].palette]),
    );
    expect(new Set(keys).size).toBe(VISITOR_KINDS.length);
  });
});

describe("変換", () => {
  it("パレットの色が RGBA になり、透明は 0 のまま", () => {
    const s = fromRows(
      ["a.", ".1"],
      [
        null,
        "#ff0000",
        "#000000",
        "#000000",
        "#000000",
        "#000000",
        "#000000",
        "#000000",
        "#000000",
        "#000000",
        "#00ff80",
      ],
    );
    expect([...toRgba(s)]).toEqual([0, 255, 128, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 255]);
  });

  it("範囲外の番号は透明にする", () => {
    const s: Sprite = { width: 1, height: 1, palette: [null, "#ffffff"], pixels: [5] };
    expect([...toRgba(s)]).toEqual([0, 0, 0, 0]);
  });

  it("空の行の並びは幅0", () => {
    expect(fromRows([], [null]).width).toBe(0);
  });

  it("描き手は、後から描いたものが上に重なり、はみ出しは切り捨てる", () => {
    const c = new Canvas(3, 2).rect(0, 0, 2, 2, 1).rect(1, 0, 5, 1, 2).rect(-1, 1, 2, 5, 3);
    expect(c.done([null, "#111111", "#222222", "#333333"]).pixels).toEqual([1, 2, 2, 3, 1, 0]);
  });
});

describe("左右反転(左へ歩く人)", () => {
  it("反転すると各行が左右逆になり、2 回反転すると元に戻る。同じ絵からは同じ物", () => {
    const s = fromRows(["12.", "..3"], [null, "#111111", "#222222", "#333333"]);
    const m = mirror(s);
    expect(m.width).toBe(3);
    expect(m.pixels).toEqual([0, 2, 1, 3, 0, 0]);
    expect(mirror(s)).toBe(m);
    expect(mirror(m).pixels).toEqual(s.pixels);
  });
});
