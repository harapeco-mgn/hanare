import { DEFAULT_LAYOUT, PERSON_DY, START_X, boxOf, enterY, type Layout } from "./layout";

/** 歩く速さ(元の絵のドット/秒)。仮値。 */
export const WALK_SPEED = 120;
/** 歩きの2コマが入れ替わる間隔(ミリ秒)。 */
export const STEP_MS = 150;

export interface WalkPose {
  /** 人の絵の左上(元の絵のドット)。 */
  readonly x: number;
  readonly y: number;
  readonly arrived: boolean;
  /** まだ道の上(区画より手前に描く)。 */
  readonly onRoad: boolean;
  /** 歩きの2コマのどちらか。 */
  readonly frame: 0 | 1;
  /** 左へ進んでいる(絵を左右反転して、進む向きを向かせる)。 */
  readonly flip: boolean;
}

/**
 * 出発 → 道を横へ(通り道の位置まで)→ 通り道を上へ → 区画の立ち位置へ横へ。距離を返す。
 * 1 列の配置では通り道が区画の真下なので、最後の横の距離は 0。
 */
function legs(
  place: number,
  layout: Layout,
): { across: number; up: number; side: number; sideDir: 1 | -1; endX: number; endY: number } {
  const box = boxOf(place, layout);
  const lane = layout.laneX[place] as number;
  const endY = box.y + PERSON_DY;
  return {
    across: lane - START_X,
    up: layout.walkY - endY,
    side: Math.abs(box.x - lane),
    sideDir: box.x >= lane ? 1 : -1,
    endX: box.x,
    endY,
  };
}

/** 出発から区画の中の立ち位置に着くまでの時間(ミリ秒)。 */
export function walkDurationMs(place: number, layout: Layout = DEFAULT_LAYOUT): number {
  const l = legs(place, layout);
  return ((l.across + l.up + l.side) / WALK_SPEED) * 1000;
}

/** 経過ミリ秒を 0 以上の数にする(負・NaN は 0、無限大はそのまま)。 */
function clean(elapsedMs: number): number {
  return Number.isNaN(elapsedMs) ? 0 : Math.max(0, elapsedMs);
}

/** 出発からの経過で、人の位置を返す。距離に比例して進み、着いたら止まる。 */
export function walkPosition(
  place: number,
  elapsedMs: number,
  layout: Layout = DEFAULT_LAYOUT,
): WalkPose {
  const t = clean(elapsedMs);
  const l = legs(place, layout);
  const total = l.across + l.up + l.side;
  const dots = Math.min(total, (t / 1000) * WALK_SPEED);
  // 所要時間との比較も見る(割り算の丸めで、所要時間ちょうどに届かないことがあるため)。
  const arrived = dots >= total || t >= walkDurationMs(place, layout);
  const lane = layout.laneX[place] as number;
  const x =
    dots <= l.across + l.up
      ? START_X + Math.min(l.across, dots)
      : lane + l.sideDir * Math.min(l.side, dots - l.across - l.up);
  const y = layout.walkY - Math.min(l.up, Math.max(0, dots - l.across));
  const frame = arrived ? 0 : ((Math.floor(t / STEP_MS) % 2) as 0 | 1);
  return {
    x: arrived ? l.endX : x,
    y: arrived ? l.endY : y,
    arrived,
    onRoad: !arrived && y > enterY(place, layout),
    frame,
    flip: !arrived && l.sideDir === -1 && dots > l.across + l.up,
  };
}

/**
 * 帰り道: 区画の立ち位置から通り道まで横へ(1 列では 0)→ 道へ下り → 道を右へ歩いて、絵の左端が画面の右端に達するまで。
 */
function exitLegs(
  place: number,
  layout: Layout,
): {
  x: number;
  lane: number;
  startY: number;
  side: number;
  sideDir: 1 | -1;
  down: number;
  right: number;
} {
  const box = boxOf(place, layout);
  const lane = layout.laneX[place] as number;
  const startY = box.y + PERSON_DY;
  return {
    x: box.x,
    lane,
    startY,
    side: Math.abs(box.x - lane),
    sideDir: lane >= box.x ? 1 : -1,
    down: layout.exitY - startY,
    right: layout.sceneW - lane,
  };
}

/** 帰り道の所要時間(ミリ秒)。歩きと同じ速さ。 */
export function exitDurationMs(place: number, layout: Layout = DEFAULT_LAYOUT): number {
  const l = exitLegs(place, layout);
  return ((l.side + l.down + l.right) / WALK_SPEED) * 1000;
}

export interface ExitPose {
  /** 人の絵の左上(元の絵のドット)。 */
  readonly x: number;
  readonly y: number;
  /** 歩き終えた(画面から出た)。 */
  readonly done: boolean;
  /** 脚の2コマのどちらか。 */
  readonly frame: 0 | 1;
  /** 左へ進んでいる(絵を左右反転して、進む向きを向かせる)。 */
  readonly flip: boolean;
}

/**
 * 帰り道の開始からの経過で、人の位置を返す。
 * 終わりの判定は所要時間との比較ひとつだけで行い、終わっていなければ x は必ず画面の右端未満にする。
 */
export function exitPosition(
  place: number,
  elapsedMs: number,
  layout: Layout = DEFAULT_LAYOUT,
): ExitPose {
  const t = clean(elapsedMs);
  const l = exitLegs(place, layout);
  if (t >= exitDurationMs(place, layout)) {
    return { x: layout.sceneW, y: layout.exitY, done: true, frame: 0, flip: false };
  }
  const dots = (t / 1000) * WALK_SPEED;
  const x =
    dots <= l.side
      ? l.x + l.sideDir * dots
      : Math.min(l.lane + Math.max(0, dots - l.side - l.down), layout.sceneW - 1e-6);
  const y = Math.min(layout.exitY, l.startY + Math.min(Math.max(0, dots - l.side), l.down));
  return {
    x,
    y,
    done: false,
    frame: (Math.floor(t / STEP_MS) % 2) as 0 | 1,
    flip: l.sideDir === -1 && dots < l.side,
  };
}
