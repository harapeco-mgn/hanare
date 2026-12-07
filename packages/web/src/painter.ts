import type { Sprite } from "./sprite";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface TextStyle {
  /** 文字の大きさ(元の絵のドット単位)。 */
  readonly size: number;
  readonly color: string;
  readonly align: "left" | "center";
}

/**
 * 描く窓口。座標はすべて元の絵のドット単位で、拡大は窓口の側で行う。
 * 本物は canvas、テストでは呼び出しを記録するだけの偽物に差し替える。
 */
export interface Painter {
  /** ポリゴンを塗る。 */
  polygon(points: readonly Point[], color: string): void;
  /** スプライトを置く(左上の座標)。 */
  sprite(sprite: Sprite, x: number, y: number): void;
  /** 文字を置く(中心の高さ)。 */
  text(text: string, x: number, y: number, style: TextStyle): void;
}
