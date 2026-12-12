import { flowerOf, groundColor, ROAD_COLOR, SLOT_W } from "../layout";
import { Canvas, toRgba, type Sprite } from "../sprite";
import { sprites } from "../sprites";

/** 共有カードの画像。人は描かない。花の区画 8 つ、温室、道、空だけ。 */
export const OGP_WIDTH = 1200;
export const OGP_HEIGHT = 630;
export interface OgpImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

// 論理の絵(ドット)。4 倍にして、下の 2 行(論理 158 行のうち 2 ドット行ぶん)を切る。
const SCALE = 4;
const W = OGP_WIDTH / SCALE;
const H = Math.ceil(OGP_HEIGHT / SCALE);

const SKY = "#eef4c8";
const MEADOW = "#cfe3a8";
const SKY_H = 30;

// 区画: 上段 4 つ(0〜3)と下段 4 つ(4〜7)。道が 2 段の間と、温室の脇を通る。
const PLOT_H = 36;
const COLS = 4;
const COL_X = 20;
const COL_STEP = 56;
const ROW_Y = [42, 108] as const;
const ROAD_Y = 84;
const ROAD_H = 16;
const HOUSE_X = 252;
const HOUSE_Y = 4;
const LANE_X = 236;
const LANE_W = 12;
const FLOWERS_PER_PLOT = 10;

/** 区画の番号だけで決まる、決まった数の並べ方(乱数は使わない)。 */
function hash(slot: number, k: number): number {
  let h = (Math.imul(slot + 1, 2654435761) + Math.imul(k, 40503) + 12345) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  return h / 4294967296;
}

function background(): Sprite {
  const palette = [null, SKY, MEADOW, ROAD_COLOR, groundColor(0), groundColor(1)];
  const c = new Canvas(W, H);
  c.rect(0, 0, W, SKY_H, 1).rect(0, SKY_H, W, H - SKY_H, 2);
  c.rect(0, ROAD_Y, W, ROAD_H, 3).rect(LANE_X, ROAD_Y - 52, LANE_W, 52, 3);
  for (let slot = 0; slot < COLS * 2; slot++) {
    const { x, y } = plotOrigin(slot);
    c.rect(x, y, SLOT_W, PLOT_H, 4 + (slot % 2));
  }
  return c.done(palette);
}

function plotOrigin(slot: number): { x: number; y: number } {
  return { x: COL_X + (slot % COLS) * COL_STEP, y: ROW_Y[Math.floor(slot / COLS)] as number };
}

function blit(dst: Uint8ClampedArray, sprite: Sprite, x0: number, y0: number): void {
  const src = toRgba(sprite);
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      const dx = x0 + x;
      const dy = y0 + y;
      if (dx < 0 || dy < 0 || dx >= W || dy >= H) continue;
      const s = (y * sprite.width + x) * 4;
      if (src[s + 3] === 0) continue;
      dst.set(src.subarray(s, s + 4), (dy * W + dx) * 4);
    }
  }
}

/** 花の区画 8 つ・温室・道・空を描いた 1200×630 の絵を返す。同じ呼び出しは同じ内容になる。 */
export function renderOgp(): OgpImage {
  const logical = new Uint8ClampedArray(W * H * 4);
  blit(logical, background(), 0, 0);
  for (let slot = 0; slot < COLS * 2; slot++) {
    const { x, y } = plotOrigin(slot);
    const flower = sprites.flowers[flowerOf(slot)];
    for (let k = 0; k < FLOWERS_PER_PLOT; k++) {
      const fx = x + 1 + Math.floor(hash(slot, k) * (SLOT_W - 7));
      const fy = y + Math.floor(hash(slot, k + 50) * (PLOT_H - flower.height));
      blit(logical, flower, fx, fy);
    }
  }
  blit(logical, sprites.greenhouse, HOUSE_X, HOUSE_Y);
  blit(logical, sprites.greenhouseFront, HOUSE_X, HOUSE_Y + 34);

  const rgba = new Uint8ClampedArray(OGP_WIDTH * OGP_HEIGHT * 4);
  for (let y = 0; y < OGP_HEIGHT; y++) {
    for (let x = 0; x < OGP_WIDTH; x++) {
      const s = (Math.floor(y / SCALE) * W + Math.floor(x / SCALE)) * 4;
      rgba.set(logical.subarray(s, s + 4), (y * OGP_WIDTH + x) * 4);
    }
  }
  return { width: OGP_WIDTH, height: OGP_HEIGHT, rgba };
}
