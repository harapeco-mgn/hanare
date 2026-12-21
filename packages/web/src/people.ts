import type { Occupancy, VisitorKind } from "@hanare/rules";
import type { Pose } from "./effects";
import { DEFAULT_LAYOUT, PERSON_DY, boxOf, enterY, type Layout } from "./layout";
import { exitDurationMs, exitPosition, walkDurationMs, walkPosition } from "./walk";

/** 歩いている人、または区画にいる人。 */
export interface Walker {
  readonly slot: number;
  readonly kind: VisitorKind;
  readonly startMs: number;
  /** 区画の中の立ち位置に着く時刻(動きの時計)。 */
  readonly arriveMs: number;
  /** 帰った(占有が空いた)時刻。まだ居るなら null。 */
  leftMs: number | null;
  /** 帰り道の所要(ミリ秒)。帰った時刻に決まる。動きを減らす設定では 0。 */
  exitMs: number;
}

/**
 * 案内の前後の占有の差から、歩く人を増やす。判定は占有と種類だけで、隣は見ない。
 * 帰る人は、着いたあと(着く前に帰る人は着いてから)区画から道へ下り、右へ歩いて消える。
 * 帰り道は見た目だけで、占有・数には関わらない。
 * 時刻は動きの時計(ミリ秒)。外から渡される。
 */
export class Walkers {
  #list: Walker[] = [];

  reset(): void {
    this.#list = [];
  }

  /** 占有を見て、増えた人を足し、空いた人に帰った時刻を付ける。1回の操作ごとに呼ぶ。 */
  sync(
    occupancy: Occupancy,
    nowMs: number,
    durationOf: (slot: number) => number = walkDurationMs,
    exitOf: (slot: number) => number = exitDurationMs,
  ): void {
    for (let slot = 0; slot < occupancy.length; slot++) {
      const now = occupancy[slot] ?? null;
      let live = this.#liveAt(slot);
      // 同じ操作のうちに別の人へ入れ替わることはルール上ないが、入れ替わっても人数が崩れないようにする。
      if (live !== undefined && (now === null || now.kind !== live.kind)) {
        live.leftMs = nowMs;
        live.exitMs = exitOf(slot);
        live = undefined;
      }
      if (now !== null && live === undefined) {
        this.#list.push({
          slot,
          kind: now.kind,
          startMs: nowMs,
          arriveMs: nowMs + durationOf(slot),
          leftMs: null,
          exitMs: 0,
        });
      }
    }
    this.#list = this.#list.filter((w) => isVisible(w, nowMs));
  }

  #liveAt(slot: number): Walker | undefined {
    return this.#list.find((w) => w.slot === slot && w.leftMs === null);
  }

  /** いま居る(帰っていない)人の、着く時刻。居なければ null。 */
  arrivalAt(slot: number): number | null {
    return this.#liveAt(slot)?.arriveMs ?? null;
  }

  /** 帰っていない人の数。占有の数と一致する。 */
  get liveCount(): number {
    return this.#list.filter((w) => w.leftMs === null).length;
  }

  /** この時刻に見えている人を、案内した順に。 */
  visible(nowMs: number): readonly Walker[] {
    return this.#list.filter((w) => isVisible(w, nowMs));
  }
}

/** 帰り道の開始(動きの時計)。着く前に帰った人は、着いてから。 */
function exitStart(w: Walker): number {
  return Math.max(w.arriveMs, w.leftMs ?? w.arriveMs);
}

/** 帰り道の経過。見えるかどうかも位置も、この1つの値から決める。 */
function exitElapsed(w: Walker, nowMs: number): number {
  return nowMs - exitStart(w);
}

/** 居る人と、帰り道を歩き終えていない人が見える。 */
function isVisible(w: Walker, nowMs: number): boolean {
  return w.leftMs === null || exitElapsed(w, nowMs) < w.exitMs;
}

export type Look = "walk0" | "walk1" | "side" | "shrug" | "front" | "leave0" | "leave1";

/** 描く1人。位置は絵の左上。 */
export interface Figure {
  readonly slot: number;
  readonly kind: VisitorKind;
  readonly x: number;
  readonly y: number;
  /** 道の上は区画より手前、区画の中は区画の絵の順で描く。 */
  readonly layer: "road" | "slot";
  readonly look: Look;
  /** 帰っていない(頭上の表示を出す)。 */
  readonly live: boolean;
  /** 左へ歩いている間だけ立てる(絵を左右反転する)。右向き・立ち止まりでは付けない。 */
  readonly flip?: true;
}

export interface Reveal {
  readonly slot: number;
  readonly pose: Pose;
}

/** 動きの時計の時刻で、人の位置と姿を返す。振り向く人は reveal で渡す(判定はしない)。 */
export function figuresAt(
  walkers: readonly Walker[],
  nowMs: number,
  reveal: Reveal | null,
  layout: Layout = DEFAULT_LAYOUT,
): readonly Figure[] {
  return walkers.map((w): Figure => {
    const live = w.leftMs === null;
    if (w.leftMs !== null) {
      const elapsed = exitElapsed(w, nowMs);
      if (elapsed >= 0) {
        const out = exitPosition(w.slot, elapsed, layout);
        return {
          slot: w.slot,
          kind: w.kind,
          x: out.x,
          y: out.y,
          layer: out.y <= enterY(w.slot, layout) ? "slot" : "road",
          look: out.frame === 0 ? "leave0" : "leave1",
          live,
          ...(out.flip ? { flip: true as const } : {}),
        };
      }
    }
    const pose = walkPosition(w.slot, nowMs - w.startMs, layout);
    const arrived = nowMs >= w.arriveMs;
    if (!arrived) {
      return {
        slot: w.slot,
        kind: w.kind,
        x: pose.x,
        y: pose.y,
        layer: pose.onRoad ? "road" : "slot",
        look: pose.frame === 0 ? "walk0" : "walk1",
        live,
        ...(pose.flip ? { flip: true as const } : {}),
      };
    }
    const box = boxOf(w.slot, layout);
    const look: Look = live && reveal !== null && reveal.slot === w.slot ? reveal.pose : "side";
    return {
      slot: w.slot,
      kind: w.kind,
      x: box.x,
      y: box.y + PERSON_DY,
      layer: "slot",
      look,
      live,
    };
  });
}
