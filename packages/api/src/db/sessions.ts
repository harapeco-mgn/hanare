import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { isConditionalCheckFailed, type Db } from "./client";
import { SESSION_TTL_SECONDS, TABLES } from "./config";

export interface SessionItem {
  session_id: string;
  seed: number;
  mode: "score_attack";
  rule_version: number;
  status: "playing" | "submitted";
  expires_at: number;
}

export class SessionNotPlayableError extends Error {
  constructor() {
    super("session is not playable");
    this.name = "SessionNotPlayableError";
  }
}

export async function createSession(
  db: Db,
  input: { sessionId: string; seed: number; ruleVersion: number; nowSec: number },
): Promise<SessionItem> {
  const item: SessionItem = {
    session_id: input.sessionId,
    seed: input.seed,
    mode: "score_attack",
    rule_version: input.ruleVersion,
    status: "playing",
    expires_at: input.nowSec + SESSION_TTL_SECONDS,
  };
  await db.send(
    new PutCommand({
      TableName: TABLES.sessions,
      Item: item,
      ConditionExpression: "attribute_not_exists(session_id)",
    }),
  );
  return item;
}

// 期限切れでも(TTL の削除が遅れていれば)返す。遊べるかは expires_at を見て呼び出し側で判断すること。
export async function getSession(db: Db, sessionId: string): Promise<SessionItem | undefined> {
  const out = await db.send(
    new GetCommand({ TableName: TABLES.sessions, Key: { session_id: sessionId } }),
  );
  return out.Item as SessionItem | undefined;
}

// playing → submitted。条件付き書き込みなので、同時に 2 回送られても 1 回しか通らない。
// TTL の削除は遅れることがあるので、期限切れも自分で弾く。
// nowSec は「秒」の epoch(ミリ秒を渡すと期限が事実上無期限になる)。
export async function markSubmitted(db: Db, sessionId: string, nowSec: number): Promise<void> {
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.sessions,
        Key: { session_id: sessionId },
        UpdateExpression: "SET #status = :submitted",
        ConditionExpression: "#status = :playing AND expires_at > :now",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":submitted": "submitted",
          ":playing": "playing",
          ":now": nowSec,
        },
      }),
    );
  } catch (e) {
    if (isConditionalCheckFailed(e)) throw new SessionNotPlayableError();
    throw e;
  }
}
