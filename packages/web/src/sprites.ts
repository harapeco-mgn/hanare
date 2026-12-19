import { VISITOR_KINDS, type VisitorKind } from "@hanare/rules";
import type { FlowerKind } from "./layout";
import { Canvas, fromRows, type Sprite } from "./sprite";

// 人のパレット番号
const OL = 1; // 輪郭・目
const SKIN = 2;
const SHOE = 3;
const BASKET = 4;
const BASKET_DARK = 5;
const STEEL = 6; // はさみ
const HAIR = 7;
const COAT = 8;
const ACCENT = 9;
const PANTS = 10;
const WHITE = 11;
const PINK = 12;

interface Look {
  readonly coat: string;
  readonly hair: string;
  readonly accent: string;
}

const LOOKS: Readonly<Record<VisitorKind, Look>> = {
  student: { coat: "#4a7ab8", hair: "#3a2a22", accent: "#d9a23a" },
  worker: { coat: "#4a5a74", hair: "#2b2a35", accent: "#b5524a" },
  elder: { coat: "#8a5a3b", hair: "#e6e2da", accent: "#7a5226" },
  phone: { coat: "#5fae55", hair: "#5a3d2b", accent: "#3c4a5a" },
  scroll: { coat: "#b5524a", hair: "#2b2a35", accent: "#9fd4ff" },
  hanami: { coat: "#7a5aa8", hair: "#5a3d2b", accent: "#e86a8a" },
  // 色は既存の人の色だけで組む(パレットを増やさない)。形で見分ける。
  careful: { coat: "#4a7ab8", hair: "#5a3d2b", accent: "#3c4a5a" },
};

/** 種類を足したのに見た目を足し忘れると、型エラーになる。 */
function unreachable(kind: never): never {
  throw new Error(`見た目が無い種類: ${String(kind)}`);
}

function paletteOf(kind: VisitorKind): (string | null)[] {
  const look = LOOKS[kind];
  return [
    null,
    "#2b2a35",
    kind === "hanami" ? "#f0b898" : "#f5cfa8",
    "#4a3a32",
    "#a8743c",
    "#7a5226",
    "#cfd3da",
    look.hair,
    look.coat,
    look.accent,
    "#3b4252",
    "#ffffff",
    "#e08080",
  ];
}

// 足元の位置(右向きの図)。
const FX = 15;
const FY = 29;

/** 脚の形。立ち姿と、歩きの2コマ(前後に開く、すれ違う)。 */
type Legs = "stand" | "open" | "pass";

function drawLegs(c: Canvas, legs: Legs): void {
  const fx = FX;
  const fy = FY;
  if (legs === "stand") {
    c.rect(fx - 3, fy - 7, 2, 7, PANTS).rect(fx + 1, fy - 7, 2, 7, PANTS);
    c.rect(fx - 4, fy - 1, 3, 1, SHOE).rect(fx + 1, fy - 1, 3, 1, SHOE);
  } else if (legs === "open") {
    c.rect(fx - 5, fy - 7, 2, 7, PANTS).rect(fx + 3, fy - 7, 2, 7, PANTS);
    c.rect(fx - 6, fy - 1, 3, 1, SHOE).rect(fx + 3, fy - 1, 3, 1, SHOE);
  } else {
    c.rect(fx - 1, fy - 7, 3, 7, PANTS);
    c.rect(fx - 2, fy - 1, 5, 1, SHOE);
  }
}

/**
 * 肩をすくめた1コマ。横向きの立ち姿から、頭の部分を1ドット下げ、肩を持ち上げる。
 * 姿勢の切り替えだけで、しゃがまない。
 */
function shrug(base: Sprite): Sprite {
  const c = new Canvas(32, 32);
  const w = base.width;
  const headRows = FY - 17; // この行より上が頭
  for (let y = headRows; y < 32; y++) {
    for (let x = 0; x < w; x++) c.rect(x, y, 1, 1, base.pixels[y * w + x] as number);
  }
  c.rect(FX - 4, FY - 17, 9, 1, COAT); // 持ち上がった肩
  for (let y = 0; y < headRows; y++) {
    for (let x = 0; x < w; x++) {
      const p = base.pixels[y * w + x] as number;
      if (p !== 0) c.rect(x, y + 1, 1, 1, p);
    }
  }
  return c.done(base.palette);
}

/**
 * 横向き(右向き)で摘む姿。立ったまま少し前かがみで、かごとはさみを持つ。
 * 種類ごとに持ち物や髪の形が違う。
 */
function side(kind: VisitorKind, legs: Legs = "stand"): Sprite {
  const c = new Canvas(32, 32);
  const fx = FX;
  const fy = FY;
  if (kind === "student") c.rect(fx - 8, fy - 17, 4, 9, ACCENT); // リュック
  drawLegs(c, legs);
  c.rect(fx - 3, fy - 16, 8, 10, COAT).rect(fx - 4, fy - 15, 1, 8, OL); // 胴(前かがみ)
  c.rect(fx - 1, fy - 23, 6, 6, SKIN).rect(fx - 2, fy - 24, 6, 3, HAIR); // 頭と髪
  c.rect(fx + 4, fy - 21, 1, 1, OL); // 目
  c.rect(fx + 4, fy - 14, 5, 2, COAT).rect(fx + 8, fy - 14, 2, 2, SKIN); // 腕と手
  c.rect(fx + 9, fy - 13, 1, 3, STEEL); // はさみ
  c.rect(fx - 7, fy - 10, 5, 4, BASKET).rect(fx - 7, fy - 11, 5, 1, BASKET_DARK); // かご
  switch (kind) {
    case "student":
      c.rect(fx - 2, fy - 24, 7, 1, ACCENT); // 帽子のつば
      break;
    case "worker":
      c.rect(fx + 3, fy - 15, 1, 5, ACCENT); // ネクタイ
      c.rect(fx - 3, fy - 16, 8, 1, WHITE); // えり
      break;
    case "elder":
      c.rect(fx + 10, fy - 10, 1, 10, BASKET_DARK); // つえ
      c.rect(fx + 9, fy - 10, 2, 1, BASKET_DARK);
      c.rect(fx - 2, fy - 24, 6, 2, HAIR); // 薄い髪
      break;
    case "phone":
      c.rect(fx + 1, fy - 22, 2, 4, ACCENT); // 耳に当てた電話
      c.rect(fx + 3, fy - 19, 2, 5, COAT); // 上げた腕
      break;
    case "scroll":
      c.rect(fx + 8, fy - 18, 3, 5, ACCENT); // 手元の画面
      c.rect(fx + 9, fy - 17, 1, 3, WHITE);
      c.rect(fx + 2, fy - 20, 3, 1, HAIR); // うつむき気味の前髪
      break;
    case "hanami":
      c.rect(fx - 2, fy - 21, 7, 1, ACCENT); // はちまき
      c.rect(fx + 2, fy - 19, 2, 1, PINK); // ほほ
      c.rect(fx - 2, fy - 26, 2, 2, ACCENT); // 頭の花
      break;
    case "careful":
      c.rect(fx - 2, fy - 23, 7, 2, ACCENT); // 目深にかぶった帽子
      c.rect(fx - 3, fy - 17, 8, 1, ACCENT); // えりを立てて首をすくめる
      break;
    default:
      return unreachable(kind);
  }
  return c.done(paletteOf(kind));
}

// 花束の色(花4種の色と茎の緑)。人のパレットの末尾に足す。
const BOUQUET_STEM = 13;
const BOUQUET_RED = 14;
const BOUQUET_YELLOW = 15;
const BOUQUET_PINK = 16;
const BOUQUET_ORANGE = 17;
const BOUQUET_COLORS = ["#4f8a3f", "#d94a4a", "#f2d13a", "#e88ab4", "#f0a82a"];

/**
 * 花束を両腕で抱えて帰る姿(右向き)。かごとはさみは持たない。
 * 立ったまま胸の前で花束を抱え、脚は歩きの2コマ(前後に開く、すれ違う)。
 */
function leave(kind: VisitorKind, legs: Legs): Sprite {
  const c = new Canvas(32, 32);
  const fx = FX;
  const fy = FY;
  if (kind === "student") c.rect(fx - 8, fy - 17, 4, 9, ACCENT); // リュック
  drawLegs(c, legs);
  c.rect(fx - 3, fy - 16, 8, 10, COAT).rect(fx - 4, fy - 15, 1, 8, OL); // 胴
  c.rect(fx - 1, fy - 23, 6, 6, SKIN).rect(fx - 2, fy - 24, 6, 3, HAIR); // 頭と髪
  c.rect(fx + 4, fy - 21, 1, 1, OL); // 目
  // 花束: 上に花、下に茎。胸の前(胴の右)に抱える。
  c.rect(fx + 4, fy - 16, 2, 2, BOUQUET_RED).rect(fx + 6, fy - 16, 2, 2, BOUQUET_YELLOW);
  c.rect(fx + 5, fy - 14, 2, 2, BOUQUET_PINK).rect(fx + 7, fy - 14, 2, 2, BOUQUET_ORANGE);
  c.rect(fx + 5, fy - 12, 4, 4, BOUQUET_STEM);
  // 両腕で抱える(袖と手)
  c.rect(fx + 1, fy - 12, 5, 2, COAT).rect(fx + 4, fy - 10, 5, 2, COAT);
  c.rect(fx + 6, fy - 12, 1, 2, SKIN).rect(fx + 9, fy - 10, 1, 2, SKIN);
  switch (kind) {
    case "student":
      c.rect(fx - 2, fy - 24, 7, 1, ACCENT); // 帽子のつば
      break;
    case "worker":
      c.rect(fx + 3, fy - 15, 1, 3, ACCENT); // ネクタイ
      c.rect(fx - 3, fy - 16, 8, 1, WHITE); // えり
      break;
    case "elder":
      c.rect(fx - 2, fy - 24, 6, 2, HAIR); // 薄い髪
      break;
    case "phone":
      c.rect(fx + 1, fy - 22, 2, 4, ACCENT); // 耳のそばの機器
      break;
    case "scroll":
      c.rect(fx + 2, fy - 20, 3, 1, HAIR); // うつむき気味の前髪
      break;
    case "hanami":
      c.rect(fx - 2, fy - 21, 7, 1, ACCENT); // はちまき
      c.rect(fx + 2, fy - 19, 2, 1, PINK); // ほほ
      c.rect(fx - 2, fy - 26, 2, 2, ACCENT); // 頭の花
      break;
    case "careful":
      c.rect(fx - 2, fy - 23, 7, 2, ACCENT); // 目深にかぶった帽子
      c.rect(fx - 3, fy - 17, 8, 1, ACCENT); // えりを立てて首をすくめる
      break;
    default:
      return unreachable(kind);
  }
  return c.done([...paletteOf(kind), ...BOUQUET_COLORS]);
}

/** 振り向いて正面を向いた姿。 */
function front(kind: VisitorKind): Sprite {
  const c = new Canvas(32, 32);
  const fx = FX;
  const fy = FY;
  c.rect(fx - 3, fy - 7, 2, 7, PANTS).rect(fx + 1, fy - 7, 2, 7, PANTS);
  c.rect(fx - 4, fy - 1, 3, 1, SHOE).rect(fx + 1, fy - 1, 3, 1, SHOE);
  c.rect(fx - 4, fy - 16, 8, 10, COAT);
  c.rect(fx - 6, fy - 15, 2, 7, COAT).rect(fx + 4, fy - 15, 2, 7, COAT); // 両腕
  c.rect(fx - 3, fy - 23, 6, 6, SKIN).rect(fx - 4, fy - 24, 8, 3, HAIR);
  c.rect(fx - 2, fy - 20, 1, 1, OL).rect(fx + 1, fy - 20, 1, 1, OL); // 目
  c.rect(fx - 1, fy - 18, 2, 1, PINK); // 口
  return c.done(paletteOf(kind));
}

/** 「……」の吹き出し。点が入った完成形と、点のない土台(点は1つずつ出すので別に描く)。 */
function bubble(withDots: boolean): Sprite {
  const dots = withDots ? "1112211122111221111" : "1111111111111111111";
  return fromRows(
    [
      ".11111111111111111.",
      "1111111111111111111",
      "1111111111111111111",
      dots,
      dots,
      "1111111111111111111",
      ".11111111111111111.",
      "......1111111......",
      ".......111.........",
      "........1..........",
    ],
    [null, "#ffffff", "#2b2a35"],
  );
}

const SIDE = Object.fromEntries(VISITOR_KINDS.map((k) => [k, side(k)])) as Record<
  VisitorKind,
  Sprite
>;
const WALK = Object.fromEntries(
  VISITOR_KINDS.map((k) => [k, [side(k, "open"), side(k, "pass")] as const]),
) as Record<VisitorKind, readonly [Sprite, Sprite]>;
const LEAVE = Object.fromEntries(
  VISITOR_KINDS.map((k) => [k, [leave(k, "open"), leave(k, "pass")] as const]),
) as Record<VisitorKind, readonly [Sprite, Sprite]>;
const SHRUG = Object.fromEntries(VISITOR_KINDS.map((k) => [k, shrug(SIDE[k])])) as Record<
  VisitorKind,
  Sprite
>;
const FRONT = Object.fromEntries(VISITOR_KINDS.map((k) => [k, front(k)])) as Record<
  VisitorKind,
  Sprite
>;

const STEM = "#4f8a3f";

const FLOWERS: Readonly<Record<FlowerKind, Sprite>> = {
  tulip: fromRows(
    [".1.1.", "11211", "11111", ".111.", "..3..", ".33..", "..3.."],
    [null, "#d94a4a", "#f08a8a", STEM],
  ),
  dandelion: fromRows(
    [".121.", "12221", ".121.", "..3..", "..3..", ".33..", "..3.."],
    [null, "#f2d13a", "#f7e58a", STEM],
  ),
  cosmos: fromRows(
    ["12.21", ".242.", "12.21", "..3..", "..3..", ".33..", "..3.."],
    [null, "#e88ab4", "#f5bcd6", STEM, "#f2d13a"],
  ),
  sunflower: fromRows(
    [".111.", "11211", "12221", "11211", "..3..", ".33..", "..3.."],
    [null, "#f0a82a", "#7a4a1e", STEM],
  ),
};

/** 区画の手前の草。人の足元を隠す。上の縁はぎざぎざ。 */
function grass(): Sprite {
  const c = new Canvas(32, 14);
  for (let x = 0; x < 32; x++) {
    const top = 3 + ((x * 7) % 4);
    c.rect(x, top, 1, 14 - top, 1);
    if (x % 3 === 0) c.rect(x, top - 1, 1, 1, 2);
  }
  return c.done([null, "#5f9a45", "#4f8a3f"]);
}

const WOOD = 1;
const GLASS = 2;
const LEAF = 3;

/** 温室の奥の壁(木枠とやわらかい色のガラス)。 */
function greenhouse(): Sprite {
  const c = new Canvas(32, 48);
  c.rect(0, 0, 32, 48, GLASS);
  c.rect(0, 0, 32, 2, WOOD).rect(0, 0, 2, 48, WOOD).rect(30, 0, 2, 48, WOOD);
  c.rect(15, 0, 2, 48, WOOD).rect(0, 22, 32, 1, WOOD);
  c.rect(4, 34, 5, 12, LEAF).rect(23, 30, 5, 16, LEAF);
  return c.done([null, "#8a6a48", "#e9efe0", "#6fa05a"]);
}

/** 温室の手前の低い壁と鉢。中の人の足元を隠す。 */
function greenhouseFront(): Sprite {
  const c = new Canvas(32, 14);
  c.rect(0, 2, 32, 12, WOOD).rect(0, 0, 32, 2, LEAF);
  c.rect(0, 2, 32, 1, 3);
  return c.done([null, "#8a6a48", "#6fa05a", "#6a4f34"]);
}

/** 受付の台。かごがのっている。 */
function counter(): Sprite {
  const c = new Canvas(44, 18);
  c.rect(0, 4, 44, 14, 1).rect(0, 4, 44, 2, 2);
  c.rect(30, 0, 10, 5, 3).rect(30, 0, 10, 1, 4);
  return c.done([null, "#b88a52", "#d9b27a", "#a8743c", "#7a5226"]);
}

export const sprites = {
  side: SIDE,
  front: FRONT,
  walk: WALK,
  leave: LEAVE,
  shrug: SHRUG,
  bubble: bubble(true),
  bubbleBase: bubble(false),
  flowers: FLOWERS,
  grass: grass(),
  greenhouse: greenhouse(),
  greenhouseFront: greenhouseFront(),
  counter: counter(),
};
