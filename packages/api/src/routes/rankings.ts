import { RULE_VERSION } from "@hanare/rules";
import type { Hono } from "hono";
import type { Db } from "../db/client";
import { boardName, listRanking } from "../db/scores";
import { getListedUsers } from "../db/users";
import { logEvent, type LogSink } from "../log";

export interface RankingsDeps {
  db: () => Db;
  log: LogSink;
}

// 返す件数の上限。クエリでは変えられない(読み取り量を呼び出し側に決めさせない)。
export const RANKING_SIZE = 20;
// 除外される行(退会済み・同名の取り直し・name_key の無い古い行)を補うため、上限の倍まで読む。
// 倍でも足りないほど除外が続く場合は、件数が上限を下回ったまま返す(許容)。
export const RANKING_FETCH = RANKING_SIZE * 2;
// 応答のキャッシュ。users の読み取り容量(5 RCU)は小さく、1 回で最大 RANKING_FETCH 件を読むため、
// 共有キャッシュ(CloudFront の設定は #38)で読み取り回数そのものを減らす。
export const RANKING_MAX_AGE_SECONDS = 30;

export interface RankingEntry {
  rank: number;
  name: string;
  score: number;
}

// ランキング。ログイン不要の GET。板は現行の RULE_VERSION で固定(クエリの指定は読まない)。
// 読み取りは GSI のクエリ 1 回 + users の BatchGet 1 回。
// 順位は 1 から始まる連番で、同点でも別の順位にする(同点は先に出した人が上、というキーの順序のまま)。
// 除外のあとで連番を振るので、退会者がいても順位は飛ばない。
// 返すのは順位・表示名・点数だけ。user_id・name_key・log は応答に載せない。ログにも件数しか出さない。
export function mountRankings(app: Hono, deps: RankingsDeps): void {
  app.get("/rankings", async (c) => {
    const board = boardName("score_attack", RULE_VERSION);
    try {
      const rows = await listRanking(deps.db(), board, RANKING_FETCH);
      const users = await getListedUsers(
        deps.db(),
        rows.flatMap((r) => (typeof r.name_key === "string" ? [r.name_key] : [])),
      );
      const entries: RankingEntry[] = [];
      for (const r of rows) {
        if (entries.length >= RANKING_SIZE) break;
        if (typeof r.name_key !== "string") continue;
        const u = users.get(r.name_key);
        if (u === undefined || u.user_id !== r.user_id) continue;
        entries.push({ rank: entries.length + 1, name: u.display_name, score: r.score });
      }
      logEvent(deps.log, "info", "rankings_read", { rows: rows.length, entries: entries.length });
      c.header("Cache-Control", `public, max-age=${RANKING_MAX_AGE_SECONDS}`);
      return c.json({ board, entries });
    } catch (e) {
      logEvent(deps.log, "error", "rankings_failed", { error: e });
      c.header("Cache-Control", "no-store");
      return c.json({ error: "internal" }, 500);
    }
  });
}
