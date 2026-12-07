import { GREENHOUSE, SLOT_COUNT } from "@hanare/rules";

/** 元の絵の大きさと配置(ドット単位)。区画は長方形で横1列、右端に離して温室。 */
export const SCENE_W = 320;
export const SCENE_H = 104;
export const SLOT_W = 32;
export const SLOT_TOP = 48;
export const SLOT_H = 48;
const MARGIN = 8;
const GREENHOUSE_GAP = 16;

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

/** 区画 0〜7、温室 8 の長方形。 */
export function boxOf(place: number): Box {
  const x =
    place === GREENHOUSE ? MARGIN + SLOT_COUNT * SLOT_W + GREENHOUSE_GAP : MARGIN + place * SLOT_W;
  return { x, y: SLOT_TOP, w: SLOT_W, h: SLOT_H };
}

/** 区画の横の中心。 */
export function centerX(place: number): number {
  const box = boxOf(place);
  return box.x + box.w / 2;
}

/**
 * 座標(元の絵のドット)から、押した区画を返す。
 * 区画の縦いっぱいが押す範囲。横は最寄りの中心を選ぶ。領域の外は null。
 */
export function hitSlot(x: number, y: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const first = boxOf(0);
  const last = boxOf(GREENHOUSE);
  if (y < SLOT_TOP || y >= SLOT_TOP + SLOT_H) return null;
  if (x < first.x || x >= last.x + last.w) return null;
  let best = 0;
  for (let place = 1; place <= GREENHOUSE; place++) {
    if (Math.abs(x - centerX(place)) <= Math.abs(x - centerX(best))) best = place;
  }
  return best;
}

/**
 * 表示の倍率(整数、2以上)。横幅と高さに収まる最大の倍率で、
 * 収まらないときは2倍を保つ(スマホは区画の列だけ横にスクロールする)。
 */
export function scaleFor(viewportW: number, viewportH: number): number {
  const byWidth = Math.floor(viewportW / SCENE_W);
  const byHeight = Math.floor((viewportH - CHROME_PX) / (HUD_H + SCENE_H));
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
