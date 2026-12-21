import { bubbleDots, pressOffset, type PressKind } from "./effects";
import { bubbleLook } from "./emphasis";
import type { Game } from "./progress";
import type { SceneFx } from "./scene";
import { buildView, type View } from "./view";

/** 区画を押した記録(押した時刻は画面の時計)。表示のためだけで、ルールの記録とは別。 */
export interface Press {
  readonly slot: number;
  readonly kind: PressKind;
  readonly atMs: number;
}

export interface Frame {
  readonly view: View;
  readonly fx: SceneFx;
}

/**
 * 1コマぶんの表示データ。遊び始める前は null。
 * 人の位置と姿、吹き出しの点、区画のずれは、進行・時刻・設定から導くだけ(判定はしない)。
 */
export function buildFrame(
  game: Game,
  press: Press | null,
  nowMs: number,
  reducedMotion: boolean,
): Frame | null {
  const session = game.session;
  if (session === null || game.stage === "title") return null;
  const reveal = game.reveal;
  return {
    view: buildView(session, game.timeFraction, reveal.pose),
    fx: {
      layout: game.layout,
      figures: game.figures(),
      bubble: bubbleDots(reveal.sinceTurnMs ?? -1, reducedMotion),
      look: bubbleLook(reveal.sinceTurnMs ?? -1, reducedMotion),
      shifts:
        press === null
          ? {}
          : { [press.slot]: pressOffset(press.kind, nowMs - press.atMs, reducedMotion) },
    },
  };
}
