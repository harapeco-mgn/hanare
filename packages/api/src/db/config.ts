// テーブル名・インデックス名・容量。Terraform 側(別 ISSUE)はこの値に合わせる。
export const TABLES = {
  sessions: "hanare-sessions",
  scores: "hanare-scores",
  users: "hanare-users",
} as const;

export const RANKING_INDEX = "ranking";

// sessions の寿命。設計書では 24 時間(仮)。
export const SESSION_TTL_SECONDS = 24 * 60 * 60;

// ログイン失敗が続いたら一時ロックする回数と秒数(設計書では 5 回・15 分、仮)。
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_SECONDS = 15 * 60;

// 常時無料枠は 25 RCU / 25 WCU。テーブルと GSI で分け合う。
export const FREE_TIER_CAPACITY = { rcu: 25, wcu: 25 } as const;

export interface Capacity {
  readonly rcu: number;
  readonly wcu: number;
}

// ランキング GSI の書き込みは、元テーブルの scores への書き込みに引きずられる。
export const CAPACITY = {
  sessions: { rcu: 8, wcu: 8 },
  scores: { rcu: 4, wcu: 5 },
  scoresRankingIndex: { rcu: 8, wcu: 5 },
  users: { rcu: 5, wcu: 5 },
} as const satisfies Record<string, Capacity>;

export function totalCapacity(capacity: Record<string, Capacity> = CAPACITY): Capacity {
  let rcu = 0;
  let wcu = 0;
  for (const c of Object.values(capacity)) {
    rcu += c.rcu;
    wcu += c.wcu;
  }
  return { rcu, wcu };
}
