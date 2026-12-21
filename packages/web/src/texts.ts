/** 画面に出す文字列は、ここだけに置く。 */
export const texts = {
  title: "花れ離れ",
  receptionLabel: "受付",
  upcomingLabel: "次に来る人",
  waitButton: (left: number): string => `待たせる(あと${left}回)`,
  /** 残りターン型の頭上の表示(上段)。 */
  turnsLeft: (n: number): string => `あと${n}`,
  /** 確率型の頭上の表示(上段)。 */
  chance: (percent: number): string => `${percent}%`,
  /** 経過ターンの表示(下段、小さく)。 */
  elapsed: (n: number): string => `${n}ターン`,
  endTurned: "……",
  endTimeout: "時間切れ",
  endExhausted: "苦情",
  endCleared: "おつかれさま",
  served: (n: number): string => `摘み終えた人 ${n}人`,
  again: "もう一度",
  share: "Xに投稿",
  shareTitle: "花れ離れ 〜男たちの暗黙の了解〜",
  bodyTimeout: "待ちくたびれて帰ってしまった",
  bodyExhausted: "みんな帰ってしまった",
  best: (n: number): string => `ベスト ${n}人`,
  bestUpdated: "ベスト更新",
  titleRuby: "はなればなれ",
  titleSub: "〜男たちの暗黙の了解〜",
  start: "はじめる",
  stageName: (n: number): string => `ステージ ${n}`,
  clearedMark: "済",
  clearedLabel: "クリア済み",
  next: "次へ",
  toAttack: "スコアアタック",
  toTitle: "タイトルへ",
  soundOn: "音あり",
  soundOff: "音なし",
  soundLabel: "音を止める",
  /** 結果画面の、記録の送信の様子(目立たせない小さな一行)。 */
  submitSending: "記録を送っています",
  submitDone: "記録を送りました",
  submitConflict: "記録を送れませんでした。もう一度遊んでみてください",
  submitLoggedOut: "ログインが切れています。ログインし直すと、次の遊びから記録を送れます",
  submitNetwork: "記録を送れませんでした。通信を確かめてください",
  submitFailed: "記録を送れませんでした",
};

/** テストが全文字列を集めるための一覧(関数は代表の数で呼ぶ)。 */
export function allTexts(): string[] {
  const out: string[] = [];
  for (const value of Object.values(texts)) {
    if (typeof value === "string") out.push(value);
    else for (const n of [0, 1, 2, 3, 20, 35, 100]) out.push(value(n));
  }
  return out;
}
