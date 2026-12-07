/** 1人あたりの制限時間(ミリ秒)。ターンが進むほど短くなり、2500 で止まる。時間は持たない。 */
export function timeLimitMs(turn: number): number {
  const t = turn > 0 ? turn : 0;
  return Math.max(2500, 6000 - t * 60);
}
