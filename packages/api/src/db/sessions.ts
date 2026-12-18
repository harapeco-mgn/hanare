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
  // 提出した人。markSubmitted が条件付きで刻む(遊び始めは未ログインなので作成時は無い)。
  user_id?: string;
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
// 同じ書き込みで、提出した認証済みの userId を刻む(status の確認と同じ 1 回の更新なので、
// 「先に別の人が使い切った」状態は status が submitted になっていて必ず弾かれる)。
// TTL の削除は遅れることがあるので、期限切れも自分で弾く。
// nowSec は「秒」の epoch(ミリ秒を渡すと期限が事実上無期限になる)。
export async function markSubmitted(
  db: Db,
  sessionId: string,
  nowSec: number,
  userId: string,
): Promise<void> {
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.sessions,
        Key: { session_id: sessionId },
        UpdateExpression: "SET #status = :submitted, user_id = :uid",
        ConditionExpression: "#status = :playing AND expires_at > :now",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":submitted": "submitted",
          ":playing": "playing",
          ":now": nowSec,
          ":uid": userId,
        },
      }),
    );
  } catch (e) {
    if (isConditionalCheckFailed(e)) throw new SessionNotPlayableError();
    throw e;
  }
}
