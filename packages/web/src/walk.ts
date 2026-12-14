import { EXIT_Y, PERSON_DY, SCENE_W, SLOT_ENTER_Y, START_X, WALK_Y, boxOf } from "./layout";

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
}

/** 出発 → 道を横へ → 区画の入口で上へ。距離を返す。 */
function legs(place: number): { across: number; up: number; endX: number; endY: number } {
  const box = boxOf(place);
  const endY = box.y + PERSON_DY;
  return { across: box.x - START_X, up: WALK_Y - endY, endX: box.x, endY };
}

/** 出発から区画の中の立ち位置に着くまでの時間(ミリ秒)。 */
export function walkDurationMs(place: number): number {
  const l = legs(place);
  return ((l.across + l.up) / WALK_SPEED) * 1000;
}

/** 経過ミリ秒を 0 以上の数にする(負・NaN は 0、無限大はそのまま)。 */
function clean(elapsedMs: number): number {
  return Number.isNaN(elapsedMs) ? 0 : Math.max(0, elapsedMs);
}

/** 出発からの経過で、人の位置を返す。距離に比例して進み、着いたら止まる。 */
export function walkPosition(place: number, elapsedMs: number): WalkPose {
  const t = clean(elapsedMs);
  const l = legs(place);
  const total = l.across + l.up;
  const dots = Math.min(total, (t / 1000) * WALK_SPEED);
  const arrived = dots >= total;
  const x = START_X + Math.min(l.across, dots);
  const y = WALK_Y - Math.max(0, dots - l.across);
  const frame = arrived ? 0 : ((Math.floor(t / STEP_MS) % 2) as 0 | 1);
  return { x, y: arrived ? l.endY : y, arrived, onRoad: !arrived && y > SLOT_ENTER_Y, frame };
}

/** 帰り道: 区画の立ち位置から横に動かず道へ下り、道を右へ歩いて、絵の左端が画面の右端に達するまで。 */
function exitLegs(place: number): { x: number; startY: number; down: number; right: number } {
  const box = boxOf(place);
  const startY = box.y + PERSON_DY;
  return { x: box.x, startY, down: EXIT_Y - startY, right: SCENE_W - box.x };
}

/** 帰り道の所要時間(ミリ秒)。歩きと同じ速さ。 */
export function exitDurationMs(place: number): number {
  const l = exitLegs(place);
  return ((l.down + l.right) / WALK_SPEED) * 1000;
}

export interface ExitPose {
  /** 人の絵の左上(元の絵のドット)。 */
  readonly x: number;
  readonly y: number;
  /** 歩き終えた(画面から出た)。 */
  readonly done: boolean;
  /** 脚の2コマのどちらか。 */
  readonly frame: 0 | 1;
}

/**
 * 帰り道の開始からの経過で、人の位置を返す。
 * 終わりの判定は所要時間との比較ひとつだけで行い、終わっていなければ x は必ず画面の右端未満にする。
 */
export function exitPosition(place: number, elapsedMs: number): ExitPose {
  const t = clean(elapsedMs);
  const l = exitLegs(place);
  if (t >= exitDurationMs(place)) return { x: SCENE_W, y: EXIT_Y, done: true, frame: 0 };
  const dots = (t / 1000) * WALK_SPEED;
  const x = Math.min(l.x + Math.max(0, dots - l.down), SCENE_W - 1e-6);
  const y = Math.min(EXIT_Y, l.startY + Math.min(dots, l.down));
  return { x, y, done: false, frame: (Math.floor(t / STEP_MS) % 2) as 0 | 1 };
}
