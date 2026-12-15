import { GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { Db } from "./client";
import { RANKING_INDEX, TABLES } from "./config";
import { makeRankKey } from "./rank-key";

export interface ScoreItem {
  session_id: string;
  board: string;
  rank_key: string;
  user_id: string;
  score: number;
  turns: number;
  log: unknown[];
  created_at: string;
}

// 板の名前。遊び方 + ルールの版。版を上げると板が分かれる。
export function boardName(mode: string, ruleVersion: number): string {
  return `${mode}#v${ruleVersion}`;
}

export async function putScore(
  db: Db,
  input: {
    sessionId: string;
    board: string;
    userId: string;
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

// 上位から読む。ランキング用の GSI を大きい順にたどる。
export async function listRanking(db: Db, board: string, limit: number): Promise<ScoreItem[]> {
  const out = await db.send(
    new QueryCommand({
      TableName: TABLES.scores,
      IndexName: RANKING_INDEX,
      KeyConditionExpression: "board = :board",
      ExpressionAttributeValues: { ":board": board },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  return (out.Items ?? []) as ScoreItem[];
}
