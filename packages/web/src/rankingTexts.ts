/** ランキングの画面に出す文字列は、ここだけに置く。 */
export const rankingTexts = {
  open: "ランキング",
  title: "ランキング",
  close: "閉じる",
  reload: "更新",
  loading: "読み込んでいます",
  empty: "まだ記録がありません",
  network: "つながりませんでした。通信を確かめてから、更新を押してください",
  busy: "混み合っています。少し待ってから、更新を押してください",
  server: "うまく読み込めませんでした。少し待ってから、更新を押してください",
  rank: (n: number): string => `${n}位`,
  score: (n: number): string => `${n}人`,
};

/** テストが全文字列を集めるための一覧(関数は代表の数で呼ぶ)。 */
export function allRankingTexts(): string[] {
  const out: string[] = [];
  for (const value of Object.values(rankingTexts)) {
    if (typeof value === "string") out.push(value);
    else for (const n of [0, 1, 2, 20, 100]) out.push(value(n));
  }
  return out;
}
