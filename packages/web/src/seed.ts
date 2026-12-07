/** 種は 0〜2^32-1 の整数。 */
const SEED_SPACE = 2 ** 32;

/**
 * 乱数の種を作る。この関数が、画面側で乱数を引く唯一の場所。
 * 乱数の関数は外から渡せる(省略時だけ標準のものを使う)。
 */
export function randomSeed(random: () => number = Math.random): number {
  return Math.min(SEED_SPACE - 1, Math.floor(random() * SEED_SPACE));
}

/**
 * 指定の種(?seed=)を読む。開発サーバーのときだけ有効で、
 * 範囲内の整数(数字だけ)でなければ無視する。例外は投げない。
 */
export function parseSeedParam(search: string, dev: boolean): number | null {
  if (!dev) return null;
  try {
    const raw = new URLSearchParams(search).get("seed");
    if (raw === null || !/^(0|[1-9][0-9]{0,9})$/.test(raw)) return null;
    const value = Number(raw);
    return value < SEED_SPACE ? value : null;
  } catch {
    return null;
  }
}

/** 指定があればそれ、なければ乱数で種を決める。 */
export function chooseSeed(
  search: string,
  dev: boolean,
  random: () => number = Math.random,
): number {
  return parseSeedParam(search, dev) ?? randomSeed(random);
}
