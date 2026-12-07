import type { Box } from "./layout";
import {
  HUD_H,
  HUD_W,
  SCENE_H,
  SCENE_W,
  SLOT_TOP,
  boxOf,
  centerX,
  flowerOf,
  groundColor,
} from "./layout";
import type { Painter, Point, TextStyle } from "./painter";
import { sprites } from "./sprites";
import type { Badge, SlotView, View } from "./view";
import { texts } from "./texts";

const INK = "#2b2a35";
const SCENE_BG = "#cfe3a8";
const HUD_BG = "#e8f2d4";
/** 人の絵の左上は、区画の上端からこの距離。 */
const PERSON_DY = 8;
/** 手前の草の位置(区画の上端から)。足元(絵の下の方)をここで隠す。 */
const GRASS_DY = 30;
const GREENHOUSE_FRONT_DY = 34;

function rectPoints(x: number, y: number, w: number, h: number): Point[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

/** 区画ごとの決まった数の並べ方。番号だけで決まり、状態には依存しない。 */
function hash(slot: number, k: number): number {
  let h = (Math.imul(slot + 1, 2654435761) + Math.imul(k, 40503) + 12345) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  return h / 4294967296;
}

const BACK_FLOWERS = 9;
const FRONT_FLOWERS = 8;

function flowerSpots(box: Box, slot: number, front: boolean): Point[] {
  const count = front ? FRONT_FLOWERS : BACK_FLOWERS;
  const base = front ? 100 : 0;
  const top = front ? box.y + GRASS_DY - 6 : box.y + 4;
  const span = front ? 8 : 20;
  return Array.from({ length: count }, (_, k) => ({
    x: box.x + 1 + Math.floor(hash(slot, base + k) * 26),
    y: top + Math.floor(hash(slot, base + k + 50) * span),
  }));
}

function drawFlowers(painter: Painter, box: Box, slot: number, front: boolean): void {
  const flower = sprites.flowers[flowerOf(slot)];
  for (const p of flowerSpots(box, slot, front)) painter.sprite(flower, p.x, p.y);
}

function drawSlot(painter: Painter, view: SlotView): void {
  const box = boxOf(view.slot);
  painter.polygon(rectPoints(box.x, box.y, box.w, box.h), groundColor(view.slot));
  const person =
    view.kind === null ? null : (view.turned ? sprites.front : sprites.side)[view.kind];
  const px = box.x;
  const py = box.y + PERSON_DY;
  if (view.slot === 8) {
    painter.sprite(sprites.greenhouse, box.x, box.y);
    if (person !== null) painter.sprite(person, px, py);
    painter.sprite(sprites.greenhouseFront, box.x, box.y + GREENHOUSE_FRONT_DY);
    return;
  }
  drawFlowers(painter, box, view.slot, false);
  if (person !== null) painter.sprite(person, px, py);
  painter.sprite(sprites.grass, box.x, box.y + GRASS_DY);
  drawFlowers(painter, box, view.slot, true);
}

const UPPER: TextStyle = { size: 8, color: INK, align: "center" };
const LOWER: TextStyle = { size: 6, color: INK, align: "center" };

function drawBadge(painter: Painter, badge: Badge, x: number, y: number): void {
  painter.text(badge.upper, x, y, UPPER);
  if (badge.lower !== null) painter.text(badge.lower, x, y + 10, LOWER);
}

/** 暗転の色(紫がかった灰。青系にしない)。濃さだけが変わる。 */
function veil(darkness: number): string {
  return `rgba(30, 22, 30, ${darkness})`;
}

/** 画面全体を一様に覆う。濃さ 0 のときは何も描かない。 */
function drawVeil(painter: Painter, w: number, h: number, darkness: number): void {
  if (darkness > 0) painter.polygon(rectPoints(0, 0, w, h), veil(darkness));
}

/** 人のいない花畑(タイトルの背景)。 */
export function renderField(painter: Painter, slots: readonly SlotView[]): void {
  painter.polygon(rectPoints(0, 0, SCENE_W, SCENE_H), SCENE_BG);
  for (const slot of slots) drawSlot(painter, slot);
}

/**
 * 区画8つと温室。区画ごとに、地面 → 奥の花 → 人 → 手前の花の順。吹き出しと頭上の表示は最後。
 * 暗転の濃さが 0 より大きいとき、最後に画面全体を覆う。
 */
export function renderScene(painter: Painter, view: View, darkness = 0): void {
  renderField(painter, view.slots);
  for (const slot of view.slots) {
    if (slot.turned) painter.sprite(sprites.bubble, centerX(slot.slot) - 10, SLOT_TOP - 1);
  }
  for (const slot of view.slots) {
    if (slot.badge !== null) drawBadge(painter, slot.badge, centerX(slot.slot), 28);
  }
  drawVeil(painter, SCENE_W, SCENE_H, darkness);
}

/** 受付の人、次に来る3人、制限時間。 */
export function renderHud(painter: Painter, view: View, darkness = 0): void {
  painter.polygon(rectPoints(0, 0, HUD_W, HUD_H), HUD_BG);
  const label: TextStyle = { size: 7, color: INK, align: "left" };
  painter.text(texts.receptionLabel, 4, 6, label);
  painter.text(texts.upcomingLabel, 56, 6, label);
  painter.sprite(sprites.side[view.reception.kind], 4, 26);
  painter.sprite(sprites.counter, 0, 46);
  painter.text(view.reception.label, 20, 20, UPPER);
  view.upcoming.forEach((p, i) => {
    painter.sprite(sprites.side[p.kind], 56 + i * 32, 26);
    painter.text(p.label, 72 + i * 32, 20, UPPER);
  });
  painter.polygon(rectPoints(4, 64, 152, 5), "#c3d4a0");
  const filled = Math.round(152 * view.timeFraction);
  if (filled > 0) painter.polygon(rectPoints(4, 64, filled, 5), INK);
  drawVeil(painter, HUD_W, HUD_H, darkness);
}
