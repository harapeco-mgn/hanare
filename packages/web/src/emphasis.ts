import { DOT_COUNT, DOT_INTERVAL_MS, POP_MS } from "./effects";

/**
 * 振り向きの吹き出しの強調の色(紫がかった灰色。青系にしない)。
 * 絵の色(パレット)ではなく、暗転と同じ描き手が塗る色。絵の色数には数えない。
 */
export const EMPHASIS_COLOR = "#6b4f6e";
/** 縁と点の太さの基本(元の絵のドット単位)。 */
export const EMPHASIS_WEIGHT = 2;
/** 拡大の脈動が始まるまで(点が揃ってから)と、その長さ(ミリ秒)。 */
export const PULSE_AT_MS = (DOT_COUNT - 1) * DOT_INTERVAL_MS + POP_MS;
export const PULSE_MS = 160;

export interface Emphasis {
  readonly color: string;
  /** 縁の太さ(ドット)。点の太さは、これより1大きい。 */
  readonly weight: number;
  /** 短い拡大の脈動を使うか。動きを減らす設定のときは使わない。 */
  readonly pulse: boolean;
}

/** 強調の決め方。動きを減らす設定のときは、色と太さだけ(脈動なし)。 */
export function emphasisFor(reducedMotion: boolean): Emphasis {
  return { color: EMPHASIS_COLOR, weight: EMPHASIS_WEIGHT, pulse: !reducedMotion };
}

export interface BubbleLook {
  readonly color: string;
  /** 縁の太さ(ドット)。 */
  readonly outline: number;
  /** 点の一辺(ドット)。 */
  readonly dotSize: number;
}

/** 振り向いてからの経過で、そのときの吹き出しの縁と点の太さ。脈動のあいだだけ縁が1ドット太る。 */
export function bubbleLook(sinceTurnMs: number, reducedMotion: boolean): BubbleLook {
  const e = emphasisFor(reducedMotion);
  const pulsing = e.pulse && sinceTurnMs >= PULSE_AT_MS && sinceTurnMs < PULSE_AT_MS + PULSE_MS;
  return { color: e.color, outline: e.weight + (pulsing ? 1 : 0), dotSize: e.weight + 1 };
}
