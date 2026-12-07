/**
 * 乱数の帯。index の範囲を用途ごとに分け、別の用途の数と衝突させない。
 * 帯の幅は 1000。
 */
export const RAND_BAND = {
  visitor: 0,
  /** 確率で帰る人の判定用。index は 1000 + 区画番号(温室は 1008)。 */
  chance: 1000,
} as const;

function mix(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) | 0;
}

/**
 * 種 + ターン + 番号から、その場で 0 以上 1 未満の数を作る。整数演算だけを使う。
 * 同じ引数なら、どこで実行しても同じ値になる。
 */
export function rand(seed: number, turn: number, index: number): number {
  let h = mix((seed | 0) ^ 0x9e3779b9);
  h = mix(h ^ Math.imul(turn | 0, 0x27d4eb2d));
  h = mix(h ^ Math.imul(index | 0, 0x165667b1));
  return (h >>> 0) / 4294967296;
}
