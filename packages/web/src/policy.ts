// プライバシーポリシーの文面。画面内の覆いに出す短い静的な表示で、ここだけに置く。
// 問い合わせ先は書かない(連絡先は人が決める)。

export interface PolicySection {
  heading: string;
  items: string[];
}

export const policyTexts = {
  title: "プライバシーポリシー",
  collectHeading: "集めるもの",
  collect: [
    "名前(ランキングに出る表示名)",
    "パスワードのハッシュ(元に戻せない形に変えたもの。パスワードそのものは保存しません)",
    "遊びの記録(ランキングに載せた遊びの操作の記録)",
    "復旧コードのハッシュ(同じく元に戻せない形に変えたもの)",
  ],
  notCollectHeading: "集めないもの",
  notCollect: ["メールアドレス", "本名、住所、電話番号などの個人情報"],
  keepHeading: "保管と公開の範囲",
  keep: [
    "ランキングに出るのは、名前と点数だけです。",
    "ログインの印として、この画面のドメインだけで使うクッキーを使います。ログインしている間だけ使い、ログアウトか退会で失効します。",
    "動作の記録(ログインや退会などの出来事、利用者の識別子、時刻など)が、運用のために最長 7 日残り、その後自動で消えます。接続元の情報が含まれることがあります。",
    "ベストの記録や音の設定は、この端末のブラウザにだけ保存します。",
    "遊ぶだけなら、登録もログインも要りません。",
  ],
  withdrawHeading: "退会",
  withdraw: [
    "ログイン中に「退会する」から手続きできます。",
    "退会すると、名前、パスワードのハッシュ、記録、復旧コードのハッシュは、ほぼ即時に消えます。",
    "遊びの途中の一時的な情報(ログインの情報・遊びの種)は、24 時間ほどで自動的に消えます。",
    "ランキングの表示は、キャッシュのため、消えるまで最大 1 分ほどかかることがあります。",
    "退会しても、運用のための動作の記録は、最長 7 日は消えません。",
    "退会は戻せません。",
  ],
} as const;

export function policySections(): PolicySection[] {
  const t = policyTexts;
  return [
    { heading: t.collectHeading, items: [...t.collect] },
    { heading: t.notCollectHeading, items: [...t.notCollect] },
    { heading: t.keepHeading, items: [...t.keep] },
    { heading: t.withdrawHeading, items: [...t.withdraw] },
  ];
}

/** テストが全文字列を集めるための一覧。 */
export function allPolicyTexts(): string[] {
  return [policyTexts.title, ...policySections().flatMap((s) => [s.heading, ...s.items])];
}
