import { GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { Db } from "./client";
import { RANKING_INDEX, TABLES } from "./config";
import { makeRankKey } from "./rank-key";

export interface ScoreItem {
  session_id: string;
  board: string;
  rank_key: string;
  user_id: string;
  // 提出した人の users の主キー。ランキングが表示名を引くために刻む。
  // 無い行(この項目を足す前に作られたもの)は、ランキングから除外される。
  name_key?: string;
  score: number;
  turns: number;
  log: unknown[];
  created_at: string;
}

// 板の名前。遊び方 + ルールの版。版を上げると板が分かれる。
export function boardName(mode: string, ruleVersion: number): string {
  return `${mode}#v${ruleVersion}`;
}

// 失敗しても sessions 側は戻らない。markSubmitted との順序・失敗時の扱いは呼び出し側(#35)で設計する。
export async function putScore(
  db: Db,
  input: {
    sessionId: string;
    board: string;
    userId: string;
    nameKey: string;
    score: number;
    turns: number;
    log: unknown[];
    createdAt: Date;
  },
): Promise<ScoreItem> {
  const item: ScoreItem = {
    session_id: input.sessionId,
    board: input.board,
    rank_key: makeRankKey(input.score, input.createdAt.getTime()),
    user_id: input.userId,
    name_key: input.nameKey,
    score: input.score,
    turns: input.turns,
    log: input.log,
    created_at: input.createdAt.toISOString(),
  };
  await db.send(
    new PutCommand({
      TableName: TABLES.scores,
      Item: item,
      ConditionExpression: "attribute_not_exists(session_id)",
    }),
  );
  return item;
}

export async function getScore(db: Db, sessionId: string): Promise<ScoreItem | undefined> {
  const out = await db.send(
    new GetCommand({ TableName: TABLES.scores, Key: { session_id: sessionId } }),
  );
  return out.Item as ScoreItem | undefined;
}

// 一覧に返す形。操作の記録(log)は大きいので含めない。
export type RankingRow = Omit<ScoreItem, "log">;

// 1 回に読む件数の上限。呼び出し元の指定がどうであれ、これで丸める。
export const MAX_RANKING_LIMIT = 100;

// 上位から読む。ランキング用の GSI を大きい順にたどる。
// 1 ページ(最大 MAX_RANKING_LIMIT 件)で止める仕様で、LastEvaluatedKey は読まない。
// log を読まないよう ProjectionExpression で絞る。GSI の射影(Terraform 側)に、
// ここで読む属性が含まれている必要がある(#38)。
export async function listRanking(db: Db, board: string, limit: number): Promise<RankingRow[]> {
  if (!Number.isFinite(limit)) throw new RangeError("limit must be a number");
  const n = Math.min(Math.max(Math.floor(limit), 1), MAX_RANKING_LIMIT);
  const out = await db.send(
    new QueryCommand({
      TableName: TABLES.scores,
      IndexName: RANKING_INDEX,
      KeyConditionExpression: "board = :board",
      ProjectionExpression:
        "session_id, board, rank_key, user_id, name_key, score, turns, created_at",
      ExpressionAttributeValues: { ":board": board },
      ScanIndexForward: false,
      Limit: n,
    }),
  );
  return (out.Items ?? []) as RankingRow[];
}
