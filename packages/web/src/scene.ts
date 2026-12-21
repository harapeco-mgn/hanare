import type { Box } from "./layout";
import {
  DEFAULT_LAYOUT,
  ROAD_COLOR,
  HUD_H,
  HUD_W,
  boxOf,
  PERSON_DY,
  centerX,
  flowerOf,
  groundColor,
  type Layout,
} from "./layout";
import { DOT_COUNT, type BubbleState, type Shift } from "./effects";
import type { BubbleLook } from "./emphasis";
import type { Figure } from "./people";
import type { Painter, Point, TextStyle } from "./painter";
import { mirror, type Sprite } from "./sprite";
import { sprites } from "./sprites";
import type { Badge, SlotView, View } from "./view";
import { texts } from "./texts";

const INK = "#2b2a35";
const SCENE_BG = "#cfe3a8";
const HUD_BG = "#e8f2d4";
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

/** 人の絵。歩きは右向きの2コマ、振り向く前の肩をすくめた姿、正面。 */
function spriteOf(figure: Figure): Sprite {
  const sprite = plainSpriteOf(figure);
  return figure.flip === true ? mirror(sprite) : sprite;
}

function plainSpriteOf(figure: Figure): Sprite {
  switch (figure.look) {
    case "walk0":
      return sprites.walk[figure.kind][0];
    case "walk1":
      return sprites.walk[figure.kind][1];
    case "leave0":
      return sprites.leave[figure.kind][0];
    case "leave1":
      return sprites.leave[figure.kind][1];
    case "shrug":
      return sprites.shrug[figure.kind];
    case "front":
      return sprites.front[figure.kind];
    default:
      return sprites.side[figure.kind];
  }
}

/** 動かない(歩きのない)ときの人。区画にいる人を、そのまま区画の中に立たせる。 */
export function settledFigures(
  slots: readonly SlotView[],
  layout: Layout = DEFAULT_LAYOUT,
): readonly Figure[] {
  return slots.flatMap((s): Figure[] => {
    if (s.kind === null) return [];
    const box = boxOf(s.slot, layout);
    return [
      {
        slot: s.slot,
        kind: s.kind,
        x: box.x,
        y: box.y + PERSON_DY,
        layer: "slot",
        look: s.turned ? "front" : "side",
        live: true,
      },
    ];
  });
}

/** 区画の絵だけをずらして描く窓口(押した手応えの沈みと震え)。 */
function shifted(painter: Painter, dx: number, dy: number): Painter {
  if (dx === 0 && dy === 0) return painter;
  return {
    polygon: (points, color) =>
      painter.polygon(
        points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        color,
      ),
    sprite: (sprite, x, y) => painter.sprite(sprite, x + dx, y + dy),
    text: (text, x, y, style) => painter.text(text, x + dx, y + dy, style),
  };
}

function drawSlot(
  painter: Painter,
  view: SlotView,
  inside: readonly Figure[],
  layout: Layout,
): void {
  const box = boxOf(view.slot, layout);
  painter.polygon(rectPoints(box.x, box.y, box.w, box.h), groundColor(view.slot));
  const drawPeople = (): void => {
    for (const f of inside) painter.sprite(spriteOf(f), f.x, f.y);
  };
  if (view.slot === layout.boxes.length - 1) {
    painter.sprite(sprites.greenhouse, box.x, box.y);
    drawPeople();
    painter.sprite(sprites.greenhouseFront, box.x, box.y + GREENHOUSE_FRONT_DY);
    return;
  }
  drawFlowers(painter, box, view.slot, false);
  drawPeople();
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

/** 画面だけの演出。省くと、動きのない静止した絵になる。 */
export interface SceneFx {
  /** 歩いている人と区画の中の人。省くと、占有のとおり区画の中に立たせる。 */
  readonly figures?: readonly Figure[];
  /** 吹き出しの点の数と大きさ。省くと完成形。 */
  readonly bubble?: BubbleState;
  /** 吹き出しの強調(色と縁・点の太さ)。省くと、強調のない元の絵。 */
  readonly look?: BubbleLook;
  /** 区画ごとの絵のずれ。 */
  readonly shifts?: Readonly<Record<number, Shift>>;
  /** ステージの配置。省くと 1 列 8 区画(従来の絵)。 */
  readonly layout?: Layout;
}

/** 道と区画。区画ごとに、地面 → 奥の花 → 人 → 手前の花の順。人のいない花畑(タイトルの背景)にも使う。 */
export function renderField(
  painter: Painter,
  slots: readonly SlotView[],
  figures: readonly Figure[] = [],
  shifts: Readonly<Record<number, Shift>> = {},
  layout: Layout = DEFAULT_LAYOUT,
): void {
  painter.polygon(rectPoints(0, 0, layout.sceneW, layout.sceneH), SCENE_BG);
  painter.polygon(
    rectPoints(0, layout.roadTop, layout.sceneW, layout.sceneH - layout.roadTop),
    ROAD_COLOR,
  );
  for (const path of layout.paths) {
    painter.polygon(rectPoints(path.x, path.y, path.w, path.h), ROAD_COLOR);
  }
  for (const slot of slots) {
    const shift = shifts[slot.slot] ?? { dx: 0, dy: 0 };
    drawSlot(
      shifted(painter, shift.dx, shift.dy),
      slot,
      figures.filter((f) => f.slot === slot.slot && f.layer === "slot"),
      layout,
    );
  }
}

/** 強調した吹き出しの縁。吹き出しの形(丸い胴としっぽ)を、太さのぶん外へ広げた色の塗り。 */
function drawBubbleOutline(painter: Painter, x: number, y: number, w: number, color: string): void {
  const rects: [number, number, number, number][] = [
    [x + 1 - w, y - w, 17 + 2 * w, 7 + 2 * w],
    [x - w, y + 1, 19 + 2 * w, 5],
    [x + 6 - w, y + 7, 7 + 2 * w, 1 + w],
    [x + 7 - w, y + 8, 3 + 2 * w, 1 + w],
    [x + 8 - w, y + 9, 1 + 2 * w, 1 + w],
  ];
  for (const [rx, ry, rw, rh] of rects) painter.polygon(rectPoints(rx, ry, rw, rh), color);
}

function drawBubble(
  painter: Painter,
  slot: number,
  bubble: BubbleState | undefined,
  look: BubbleLook | undefined,
  layout: Layout,
): void {
  const x = centerX(slot, layout) - 10;
  const y = boxOf(slot, layout).y - 1;
  const complete = bubble === undefined || (bubble.dots >= DOT_COUNT && bubble.scale === 1);
  if (look === undefined && complete) {
    painter.sprite(sprites.bubble, x, y);
    return;
  }
  const dots = bubble?.dots ?? DOT_COUNT;
  const scale = bubble?.scale ?? 1;
  const base = look?.dotSize ?? 2;
  const color = look?.color ?? INK;
  if (look !== undefined) drawBubbleOutline(painter, x, y, look.outline, look.color);
  painter.sprite(sprites.bubbleBase, x, y);
  for (let k = 0; k < dots; k++) {
    const size = k === dots - 1 ? Math.round(base * scale) : base;
    const left = x + 4 + 5 * k - Math.floor(size / 2);
    const top = y + 4 - Math.floor(size / 2);
    painter.polygon(rectPoints(left, top, size, size), color);
  }
}

/**
 * 道と区画と温室。道の上の人は区画より手前に描く。吹き出しと頭上の表示は最後。
 * 暗転の濃さが 0 より大きいとき、最後に画面全体を覆う。
 */
export function renderScene(painter: Painter, view: View, darkness = 0, fx: SceneFx = {}): void {
  const layout = fx.layout ?? DEFAULT_LAYOUT;
  const figures = fx.figures ?? settledFigures(view.slots, layout);
  renderField(painter, view.slots, figures, fx.shifts, layout);
  // 道の上は、歩く人 → 帰る人の順(帰る人は一段手前の道を通る)。
  const leaving = (f: Figure): boolean => f.look === "leave0" || f.look === "leave1";
  for (const f of figures)
    if (f.layer === "road" && !leaving(f)) painter.sprite(spriteOf(f), f.x, f.y);
  for (const f of figures)
    if (f.layer === "road" && leaving(f)) painter.sprite(spriteOf(f), f.x, f.y);
  for (const slot of view.slots) {
    if (slot.turned) drawBubble(painter, slot.slot, fx.bubble, fx.look, layout);
  }
  for (const f of figures) {
    const badge = f.live ? (view.slots[f.slot]?.badge ?? null) : null;
    if (badge !== null) drawBadge(painter, badge, f.x + 16, f.y - 28);
  }
  drawVeil(painter, layout.sceneW, layout.sceneH, darkness);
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
