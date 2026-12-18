const SCORE_DIGITS = 7;
const TIME_DIGITS = 15;
const MAX_SCORE = 10 ** SCORE_DIGITS - 1;
const MAX_TIME_MS = 10 ** TIME_DIGITS - 1;

// 点数と日時をつなげた並べ替え用のキー。GSI のソートキーを大きい順に読むと、
// 点数が大きい人が上、同点なら先に出した人(日時が小さい人)が上になる。
// 日時は「上限 - ミリ秒」にして、早いほど大きい数にする。
export function makeRankKey(score: number, createdAtMs: number): string {
  if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) {
    throw new RangeError("score out of range");
  }
  if (!Number.isInteger(createdAtMs) || createdAtMs < 0 || createdAtMs > MAX_TIME_MS) {
    throw new RangeError("time out of range");
  }
  const s = String(score).padStart(SCORE_DIGITS, "0");
  const t = String(MAX_TIME_MS - createdAtMs).padStart(TIME_DIGITS, "0");
  return `${s}#${t}`;
}
