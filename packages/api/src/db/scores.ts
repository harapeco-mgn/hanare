import { BatchWriteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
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

// ---- 退会(#37)----
//
// scores には user_id の索引が無い(主キーは session_id、GSI は board 別のランキング用)。
// 新しい GSI は足さず(無料枠 25 RCU / 25 WCU は割り振り済みで、読み取りに空きが無い)、
// ランキング GSI を board ごとに読み、user_id で絞って session_id を集める。
// GSI の射影に log は含まれないので 1 件が小さく、退会は稀なので読み取りの総量は許容する。
// 旧版の board も消すため、board の一覧は版 1 から現行の版まで数え上げる。
// 注意: GSI は結果整合。直前に提出した記録が索引に載る前に退会すると、その行は残りうる
// (users 行が無いのでランキングには出ず、結び付けもできない)。
export function boardsUpTo(mode: string, currentVersion: number): string[] {
  const out: string[] = [];
  for (let v = 1; v <= currentVersion; v++) out.push(boardName(mode, v));
  return out;
}

export interface ScorePage {
  sessionIds: string[];
  // 次のページがあるときだけ入る。
  nextKey?: Record<string, unknown>;
}

// board を 1 ページ(DynamoDB の 1MB まで)読み、userId の記録の session_id を返す。
export async function findScoreIdsByUser(
  db: Db,
  board: string,
  userId: string,
  startKey?: Record<string, unknown>,
): Promise<ScorePage> {
  const out = await db.send(
    new QueryCommand({
      TableName: TABLES.scores,
      IndexName: RANKING_INDEX,
      KeyConditionExpression: "board = :board",
      FilterExpression: "user_id = :uid",
      ProjectionExpression: "session_id, user_id",
      ExpressionAttributeValues: { ":board": board, ":uid": userId },
      ...(startKey ? { ExclusiveStartKey: startKey } : {}),
    }),
  );
  const sessionIds = (out.Items ?? []).map((i) => String(i["session_id"]));
  return out.LastEvaluatedKey
    ? { sessionIds, nextKey: out.LastEvaluatedKey as Record<string, unknown> }
    : { sessionIds };
}

// BatchWriteItem の上限は 25 件。1 回の書き込み量(WCU)も抑えるため、さらに小さく分ける。
export const DELETE_BATCH_SIZE = 10;
// UnprocessedItems(容量超過で受け付けられなかった分)を、同じ呼び出しの中で再試行する最大回数。
export const DELETE_MAX_ATTEMPTS = 5;

export class DeleteIncompleteError extends Error {
  constructor() {
    super("some scores were not deleted");
    this.name = "DeleteIncompleteError";
  }
}

// 1 バッチ(DELETE_BATCH_SIZE 件以下)を消す。残りが出たら間を空けて再試行し、尽きたら例外。
// 存在しない行の削除は成功扱いなので、途中失敗のあとにもう一度呼んで構わない。
export async function deleteScoreBatch(
  db: Db,
  sessionIds: string[],
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  if (sessionIds.length === 0) return;
  if (sessionIds.length > DELETE_BATCH_SIZE) throw new RangeError("batch too large");
  let pending: Record<string, unknown>[] = sessionIds.map((id) => ({
    DeleteRequest: { Key: { session_id: id } },
  }));
  for (let attempt = 1; ; attempt++) {
    const out = await db.send(
      new BatchWriteCommand({ RequestItems: { [TABLES.scores]: pending as never } }),
    );
    pending = (out.UnprocessedItems?.[TABLES.scores] ?? []) as Record<string, unknown>[];
    if (pending.length === 0) return;
    if (attempt >= DELETE_MAX_ATTEMPTS) throw new DeleteIncompleteError();
    await sleep(100 * 2 ** (attempt - 1));
  }
}
