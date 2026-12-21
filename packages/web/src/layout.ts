import { STAGES, type StageDef, type StageId } from "@hanare/rules";

/** 元の絵の大きさと配置(ドット単位)。1列のステージは区画が長方形で横1列、右端に離して温室。 */
export const SCENE_W = 320;
export const SCENE_H = 120;
export const SLOT_W = 32;
export const SLOT_TOP = 48;
export const SLOT_H = 48;
/** 区画の手前(下)の道。上端は区画の下端。 */
export const ROAD_TOP = SLOT_TOP + SLOT_H;
export const ROAD_COLOR = "#dccb9f";
/** 人の絵(32×32)の左上は、区画の上端からこの距離。足元は絵の 29 行目。 */
export const PERSON_DY = 8;
export const PERSON_FOOT = 29;
/** 道を歩く人の絵の上端(足元が道の中ほど)。歩き出しの横位置は列の左端。 */
export const WALK_Y = 79;
export const START_X = 0;
/** 帰る人が通る道の絵の上端。歩いてくる人より一段手前で、足元(+29)が画面に収まる。 */
export const EXIT_Y = 88;
/** 絵の上端がこれ以下になると、足元が区画の中に入る(区画の絵の順で描く)。 */
export const SLOT_ENTER_Y = SLOT_TOP + SLOT_H - PERSON_FOOT;
const MARGIN = 8;
const GREENHOUSE_GAP = 16;
/** 押す範囲を、区画の絵の外へ広げる幅(横も縦も)。 */
const HIT_MARGIN = 8;

/** 受付・次の3人・制限時間の帯。 */
export const HUD_W = 160;
export const HUD_H = 72;

/** 画面の上下に取っておく、ほかの要素(ボタンの行、余白)の高さ(CSS ピクセル)。 */
const CHROME_PX = 96;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * ステージごとの画面の配置。区画の番号は rules の近接の表と同じで、温室は区画数と同じ番号。
 * 歩きの道すじは見た目だけのもので、ルールには関わらない。
 */
export interface Layout {
  readonly sceneW: number;
  readonly sceneH: number;
  /** 区画(0〜区画数-1)と温室(区画数)の長方形。 */
  readonly boxes: readonly Box[];
  /** 歩き出し・帰りの道の高さ(人の絵の上端)と、道の上端。 */
  readonly walkY: number;
  readonly exitY: number;
  readonly roadTop: number;
  /** 区画ごとの、道から上がる(区画から道へ下りる)縦の通り道の、人の絵の左端。 */
  readonly laneX: readonly number[];
  /** 区画の間の通り道として道の色で塗る長方形(ない配置では空)。 */
  readonly paths: readonly Box[];
  /** 押す範囲の外枠(これより外は押していない)。 */
  readonly bounds: Box;
}

function lineLayout(slotCount: number): Layout {
  const boxes: Box[] = Array.from({ length: slotCount + 1 }, (_, place) => ({
    x: place === slotCount ? MARGIN + slotCount * SLOT_W + GREENHOUSE_GAP : MARGIN + place * SLOT_W,
    y: SLOT_TOP,
    w: SLOT_W,
    h: SLOT_H,
  }));
  const first = boxes[0] as Box;
  const last = boxes[slotCount] as Box;
  return {
    sceneW: last.x + last.w + MARGIN,
    sceneH: SCENE_H,
    boxes,
    walkY: WALK_Y,
    exitY: EXIT_Y,
    roadTop: ROAD_TOP,
    laneX: boxes.map((b) => b.x),
    paths: [],
    bounds: { x: first.x, y: SLOT_TOP, w: last.x + last.w - first.x, h: SLOT_H },
  };
}

/** 円環の幅の半分・上下の段の間隔など(区画の中心で数える)。 */
const RING_COL_X = 36;
const RING_SIDE_X = 84;
const RING_ROW_H = SLOT_H;
const RING_GREENHOUSE_GAP = 32;

/**
 * 6 区画を六角形に並べた円環。区画の番号は時計回り: 0=奥の左、1=奥の右、2=真ん中の右、3=手前の右、4=手前の左、5=真ん中の左。
 * 0 と 5 も、3 と 4 も、辺でつながる(近接の表と同じ)。真ん中の広場から、どの区画へも歩いて入れる。温室は円環の外の右に離す。
 */
function ringLayout(slotCount: number): Layout {
  if (slotCount !== 6) throw new Error("円環の配置は 6 区画だけ");
  const cx = MARGIN + RING_SIDE_X + SLOT_W / 2;
  const rowY = [SLOT_TOP, SLOT_TOP + RING_ROW_H, SLOT_TOP + 2 * RING_ROW_H] as const;
  const at = (centerDx: number, y: number): Box => ({
    x: cx + centerDx - SLOT_W / 2,
    y,
    w: SLOT_W,
    h: SLOT_H,
  });
  const ringRight = cx + RING_SIDE_X + SLOT_W / 2;
  const roadTop = rowY[2] + SLOT_H;
  const boxes: Box[] = [
    at(-RING_COL_X, rowY[0]),
    at(RING_COL_X, rowY[0]),
    at(RING_SIDE_X, rowY[1]),
    at(RING_COL_X, rowY[2]),
    at(-RING_COL_X, rowY[2]),
    at(-RING_SIDE_X, rowY[1]),
    { x: ringRight + RING_GREENHOUSE_GAP, y: rowY[2], w: SLOT_W, h: SLOT_H },
  ];
  const house = boxes[6] as Box;
  const lane = cx - SLOT_W / 2;
  const colGap = 2 * RING_COL_X - SLOT_W;
  return {
    sceneW: house.x + house.w + MARGIN,
    sceneH: roadTop + SCENE_H - ROAD_TOP,
    boxes,
    walkY: roadTop - (ROAD_TOP - WALK_Y),
    exitY: roadTop - (ROAD_TOP - EXIT_Y),
    roadTop,
    laneX: boxes.map((_, place) => (place === 6 ? (boxes[6] as Box).x : lane)),
    paths: [
      { x: cx - colGap / 2, y: rowY[0], w: colGap, h: roadTop - rowY[0] },
      {
        x: MARGIN + SLOT_W,
        y: rowY[1],
        w: ringRight - SLOT_W - (MARGIN + SLOT_W),
        h: SLOT_H,
      },
    ],
    bounds: { x: MARGIN, y: SLOT_TOP, w: house.x + house.w - MARGIN, h: roadTop - SLOT_TOP },
  };
}

/** ステージの定義から配置を作る。円形は ring6 だけ、ほかは 1 列。 */
export function layoutOf(def: StageDef): Layout {
  return def.id === "ring6" ? ringLayout(def.slotCount) : lineLayout(def.slotCount);
}

export const LAYOUTS: Readonly<Record<StageId, Layout>> = {
  line8: layoutOf(STAGES.line8),
  line5: layoutOf(STAGES.line5),
  ring6: layoutOf(STAGES.ring6),
};

/** スコアアタックと 1 列 8 区画の配置(従来の絵)。省略したときの配置。 */
export const DEFAULT_LAYOUT: Layout = LAYOUTS.line8;

/** 区画・温室の長方形。 */
export function boxOf(place: number, layout: Layout = DEFAULT_LAYOUT): Box {
  return layout.boxes[place] as Box;
}

/** 区画の横の中心。 */
export function centerX(place: number, layout: Layout = DEFAULT_LAYOUT): number {
  const box = boxOf(place, layout);
  return box.x + box.w / 2;
}

/** 区画の縦の中心。 */
export function centerY(place: number, layout: Layout = DEFAULT_LAYOUT): number {
  const box = boxOf(place, layout);
  return box.y + box.h / 2;
}

/** 人の絵の上端がこれ以下になると、足元が区画の中に入る(その区画の絵の順で描く)。 */
export function enterY(place: number, layout: Layout = DEFAULT_LAYOUT): number {
  const box = boxOf(place, layout);
  return box.y + box.h - PERSON_FOOT;
}

/**
 * 座標(元の絵のドット)から、押した区画を返す。
 * 区画の絵を縦横に少し広げた範囲(配置の外枠の中)が押す範囲で、重なるときは最寄りの中心を選ぶ。領域の外は null。
 * 1 列の配置では、区画の縦いっぱいがそのまま押す範囲になる。
 */
export function hitSlot(x: number, y: number, layout: Layout = DEFAULT_LAYOUT): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const b = layout.bounds;
  if (x < b.x || x >= b.x + b.w || y < b.y || y >= b.y + b.h) return null;
  let best: number | null = null;
  let bestDist = Infinity;
  layout.boxes.forEach((box, place) => {
    const inside =
      x >= box.x - HIT_MARGIN &&
      x < box.x + box.w + HIT_MARGIN &&
      y >= box.y - HIT_MARGIN &&
      y < box.y + box.h + HIT_MARGIN;
    if (!inside) return;
    const d = (x - centerX(place, layout)) ** 2 + (y - centerY(place, layout)) ** 2;
    if (d <= bestDist) {
      best = place;
      bestDist = d;
    }
  });
  return best;
}

/**
 * 表示の倍率(整数、2以上)。横幅と高さに収まる最大の倍率で、
 * 収まらないときは2倍を保つ(スマホは区画の列だけ横にスクロールする)。
 */
export function scaleFor(
  viewportW: number,
  viewportH: number,
  layout: Layout = DEFAULT_LAYOUT,
): number {
  const byWidth = Math.floor(viewportW / layout.sceneW);
  const byHeight = Math.floor((viewportH - CHROME_PX) / (HUD_H + layout.sceneH));
  const fit = Math.min(byWidth, byHeight);
  return Number.isFinite(fit) ? Math.max(2, fit) : 2;
}

const FLOWERS = ["tulip", "dandelion", "cosmos", "sunflower"] as const;
export type FlowerKind = (typeof FLOWERS)[number];

/** 花は左からチューリップ、たんぽぽ、コスモス、ひまわりの繰り返し。 */
export function flowerOf(place: number): FlowerKind {
  return FLOWERS[place % FLOWERS.length] as FlowerKind;
}

/** 区画の地面の色。番号だけで決まる(占有・受付・終了には依存しない)。 */
export function groundColor(place: number): string {
  return place % 2 === 1 ? "#8fc06a" : "#9cca74";
}
