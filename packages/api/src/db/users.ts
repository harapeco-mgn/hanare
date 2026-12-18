import {
  BatchGetCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { isConditionalCheckFailed, type Db } from "./client";
import { LOGIN_LOCK_SECONDS, LOGIN_MAX_FAILURES, TABLES } from "./config";

// 保存形。ハッシュを含むので、ログイン検証の内部だけで使う(getLoginRecord)。
export interface UserItem {
  name_key: string;
  user_id: string;
  display_name: string;
  password_hash: string;
  recovery_hash: string;
  failed_count: number;
  locked_until: number;
  // 発行済みトークンの世代。復旧・パスワード変更で +1 して、古いトークンを全て失効させる。
  // 無い行(この項目を足す前に作られたもの)は 0 とみなす。
  session_version?: number;
  created_at: string;
}

// 外へ返してよい形。ハンドラが c.json(user) とそのまま返しても秘密は出ない。
export interface PublicUser {
  user_id: string;
  display_name: string;
  created_at: string;
}

function toPublic(u: UserItem): PublicUser {
  return { user_id: u.user_id, display_name: u.display_name, created_at: u.created_at };
}

export class NameTakenError extends Error {
  constructor() {
    super("name already taken");
    this.name = "NameTakenError";
  }
}

export class InvalidNameError extends Error {
  constructor() {
    super("invalid name");
    this.name = "InvalidNameError";
  }
}

// 表示名の長さの上限(コードポイント数)。キーが DynamoDB の 2048 バイトを超えないための歯止めも兼ねる。
export const NAME_MAX_LENGTH = 50;

// 制御文字(Cc)と書式文字(Cf: ゼロ幅・向き制御など)を除き、前後の空白を落とす。
function cleanName(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
}

// 重複判定用に、全角半角と大文字小文字をそろえ、見えない文字と前後の空白を除く。
// 空、または長すぎる名前は InvalidNameError。
export function toNameKey(displayName: string): string {
  const key = cleanName(displayName.normalize("NFKC")).toLowerCase();
  if (key === "" || [...key].length > NAME_MAX_LENGTH) throw new InvalidNameError();
  return key;
}

export async function createUser(
  db: Db,
  input: {
    userId: string;
    displayName: string;
    passwordHash: string;
    recoveryHash: string;
    createdAt: Date;
  },
): Promise<PublicUser> {
  const item: UserItem = {
    name_key: toNameKey(input.displayName),
    user_id: input.userId,
    display_name: cleanName(input.displayName),
    password_hash: input.passwordHash,
    recovery_hash: input.recoveryHash,
    failed_count: 0,
    locked_until: 0,
    session_version: 0,
    created_at: input.createdAt.toISOString(),
  };
  try {
    await db.send(
      new PutCommand({
        TableName: TABLES.users,
        Item: item,
        ConditionExpression: "attribute_not_exists(name_key)",
      }),
    );
  } catch (e) {
    if (isConditionalCheckFailed(e)) throw new NameTakenError();
    throw e;
  }
  return toPublic(item);
}

// 公開してよい項目だけを読む(ProjectionExpression と toPublic の二重で絞る)。
// 不正な名前(空・長すぎ)は「いない」と同じ undefined。
export async function getUserByName(db: Db, displayName: string): Promise<PublicUser | undefined> {
  const nameKey = safeNameKey(displayName);
  if (nameKey === undefined) return undefined;
  const out = await db.send(
    new GetCommand({
      TableName: TABLES.users,
      Key: { name_key: nameKey },
      ProjectionExpression: "user_id, display_name, created_at",
    }),
  );
  return out.Item ? toPublic(out.Item as UserItem) : undefined;
}

// ログイン検証専用。ハッシュを含む保存形をそのまま返すので、レスポンスやログに渡さないこと。
export async function getLoginRecord(db: Db, displayName: string): Promise<UserItem | undefined> {
  const nameKey = safeNameKey(displayName);
  if (nameKey === undefined) return undefined;
  const out = await db.send(
    new GetCommand({ TableName: TABLES.users, Key: { name_key: nameKey } }),
  );
  return out.Item as UserItem | undefined;
}

// 本人確認専用(退会)。name_key で引く。ハッシュを含む保存形なので、レスポンスやログに渡さないこと。
export async function getLoginRecordByKey(db: Db, nameKey: string): Promise<UserItem | undefined> {
  const out = await db.send(
    new GetCommand({ TableName: TABLES.users, Key: { name_key: nameKey } }),
  );
  return out.Item as UserItem | undefined;
}

// 退会。user_id が一致するときだけ消す(退会後に同じ名前を別人が取り直していても、その人は消さない)。
// 既に無い・別人のときは何もせず false(再実行しても結果は同じ)。
export async function deleteUser(db: Db, nameKey: string, userId: string): Promise<boolean> {
  try {
    await db.send(
      new DeleteCommand({
        TableName: TABLES.users,
        Key: { name_key: nameKey },
        ConditionExpression: "user_id = :uid",
        ExpressionAttributeValues: { ":uid": userId },
      }),
    );
    return true;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return false;
    throw e;
  }
}

// トークンの照合専用。秘密(ハッシュ)を含まない項目だけを読む。無ければ undefined(退会済み・存在しない)。
export interface SessionState {
  user_id: string;
  session_version: number;
}

export async function getSessionState(db: Db, nameKey: string): Promise<SessionState | undefined> {
  const out = await db.send(
    new GetCommand({
      TableName: TABLES.users,
      Key: { name_key: nameKey },
      ProjectionExpression: "user_id, session_version",
    }),
  );
  if (!out.Item) return undefined;
  return {
    user_id: String(out.Item["user_id"]),
    session_version: Number(out.Item["session_version"] ?? 0),
  };
}

function safeNameKey(displayName: string): string | undefined {
  try {
    return toNameKey(displayName);
  } catch (e) {
    if (e instanceof InvalidNameError) return undefined;
    throw e;
  }
}

// nowSec は「秒」の epoch。ミリ秒を渡すとロックが事実上解けなくなるので注意。
export function isLocked(user: Pick<UserItem, "locked_until">, nowSec: number): boolean {
  return user.locked_until > nowSec;
}

export type LoginFailureResult =
  { found: false } | { found: true; failedCount: number; locked: boolean };

// ログイン失敗を 1 つ数える。1 回の呼び出しは、次のどれか 1 つの条件付き更新で終わる(行をまたぐ
// 二段更新にしないので、間に reset が入っても「count=0 なのに locked_until だけ残る」形にならない)。
//   1. ロック期限が過ぎている: 数え直して今回を 1 回目にし、期限を 0 に戻す。
//   2. 未ロックで、今回が上限に届く(または超えている): count を進めると同時にロックの期限を入れる。
//   3. それ以外: count だけ進める(ロック中なら期限は延ばさない)。
// 名前がなければ行を作らず { found: false } を返す(例外にしない。呼び出し側は存在を悟らせない応答にすること)。
// 残る競合: 同時に来た失敗は、それぞれ別々に原子的に数えられる(取りこぼしは無い)。ただし
// 「ロックを読む → 照合 → 失敗を数える」の順では同時リクエストが 5 回を超えて試せる。
// 呼び出し側で、照合の前に試行を数えて枠を確保すること(#33, #34)。
export async function recordLoginFailure(
  db: Db,
  nameKey: string,
  nowSec: number,
): Promise<LoginFailureResult> {
  const key = { name_key: nameKey };
  const attempts: Array<{
    UpdateExpression: string;
    ConditionExpression: string;
    ExpressionAttributeValues: Record<string, number>;
  }> = [
    {
      UpdateExpression: "SET failed_count = :one, locked_until = :zero",
      ConditionExpression:
        "attribute_exists(name_key) AND locked_until > :zero AND locked_until <= :now",
      ExpressionAttributeValues: { ":one": 1, ":zero": 0, ":now": nowSec },
    },
    {
      UpdateExpression: "SET failed_count = failed_count + :one, locked_until = :until",
      ConditionExpression:
        "attribute_exists(name_key) AND locked_until = :zero AND failed_count >= :prev",
      ExpressionAttributeValues: {
        ":one": 1,
        ":zero": 0,
        ":prev": LOGIN_MAX_FAILURES - 1,
        ":until": nowSec + LOGIN_LOCK_SECONDS,
      },
    },
    {
      UpdateExpression: "ADD failed_count :one",
      ConditionExpression: "attribute_exists(name_key)",
      ExpressionAttributeValues: { ":one": 1 },
    },
  ];
  for (const a of attempts) {
    try {
      const out = await db.send(
        new UpdateCommand({ TableName: TABLES.users, Key: key, ReturnValues: "ALL_NEW", ...a }),
      );
      const failedCount = Number(out.Attributes?.["failed_count"] ?? 0);
      const lockedUntil = Number(out.Attributes?.["locked_until"] ?? 0);
      return { found: true, failedCount, locked: lockedUntil > nowSec };
    } catch (e) {
      if (!isConditionalCheckFailed(e)) throw e;
    }
  }
  return { found: false };
}

export type LoginClaim = { found: false } | { found: true; allowed: boolean; attemptCount: number };

// ログインの試行の枠を、照合の前に 1 つ確保する。recordLoginFailure と同じ原子的な更新で数えるので、
// 同時に来た要求は別々の番号をもらい、上限(5 回)を超えて試せない。
//   allowed: 今回の番号が上限以内。false なら照合せずに拒否すること(正しいパスワードでも)。
//   1〜5 回目は照合してよい(5 回目は、これで失敗するとロックが入る回)。6 回目以降はロック中。
//   ロック期限が過ぎていれば recordLoginFailure が数え直して 1 回目になる。
// 判定を戻り値の locked ではなく番号にするのは、locked は 5 回目でも true になるため
// (それで拒否すると実質 4 回しか試せない)。count が上限以上でロック期限が空の食い違いが
// 競合で起きても、番号は進むので 6 回目以降は拒否される。
// 照合に成功したら resetLoginFailures で戻す。失敗したときは何もしなくてよい(もう数えてある)。
export async function claimLoginAttempt(
  db: Db,
  nameKey: string,
  nowSec: number,
): Promise<LoginClaim> {
  const r = await recordLoginFailure(db, nameKey, nowSec);
  if (!r.found) return { found: false };
  return { found: true, allowed: r.failedCount <= LOGIN_MAX_FAILURES, attemptCount: r.failedCount };
}

// パスワードのハッシュを強い値に保存し直す。取得してから書くまでの間に変わっていたら(別の更新が先に
// 入ったら)書かない。書いたら true。
export async function updatePasswordHash(
  db: Db,
  nameKey: string,
  expectedOldHash: string,
  newHash: string,
): Promise<boolean> {
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.users,
        Key: { name_key: nameKey },
        UpdateExpression: "SET password_hash = :new",
        ConditionExpression: "attribute_exists(name_key) AND password_hash = :old",
        ExpressionAttributeValues: { ":new": newHash, ":old": expectedOldHash },
      }),
    );
    return true;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return false;
    throw e;
  }
}

// 成功したら数えと期限を戻す。名前がなければ行を作らず false。
export async function resetLoginFailures(db: Db, nameKey: string): Promise<boolean> {
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.users,
        Key: { name_key: nameKey },
        UpdateExpression: "SET failed_count = :zero, locked_until = :zero",
        ConditionExpression: "attribute_exists(name_key)",
        ExpressionAttributeValues: { ":zero": 0 },
      }),
    );
    return true;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return false;
    throw e;
  }
}

// 復旧の確定。パスワードと復旧コードを差し替え、session_version を +1 し、失敗の数えとロックを戻す。
// すべて 1 回の条件付き更新で行い、条件は「元の復旧ハッシュのまま」。同じ復旧コードを同時に使った
// 2 本目は条件に落ちて false になる(二重に成功しない)。成功したら true。
export async function recoverPassword(
  db: Db,
  nameKey: string,
  expectedOldRecoveryHash: string,
  newPasswordHash: string,
  newRecoveryHash: string,
): Promise<boolean> {
  try {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.users,
        Key: { name_key: nameKey },
        UpdateExpression:
          "SET password_hash = :pw, recovery_hash = :rc, failed_count = :zero, locked_until = :zero ADD session_version :one",
        ConditionExpression: "attribute_exists(name_key) AND recovery_hash = :old",
        ExpressionAttributeValues: {
          ":pw": newPasswordHash,
          ":rc": newRecoveryHash,
          ":old": expectedOldRecoveryHash,
          ":zero": 0,
          ":one": 1,
        },
      }),
    );
    return true;
  } catch (e) {
    if (isConditionalCheckFailed(e)) return false;
    throw e;
  }
}

// ランキングが表示名を引く。name_key ごとに公開してよい 2 項目だけを読む(BatchGet 1 回)。
// 呼び出し側が user_id の一致を確かめる(退会後に同じ名前を別人が取り直した行を除くため)。
// 無い name_key(退会済み)は結果に含まれない。重複したキーは本物の DynamoDB が拒否するので、ここで除く。
// 一度に引ける上限は 100 件(本物の上限)。未処理のキーが残ったら例外(部分的な結果を返さない)。
export const MAX_BATCH_KEYS = 100;

export interface ListedUser {
  user_id: string;
  display_name: string;
}

export async function getListedUsers(
  db: Db,
  nameKeys: readonly string[],
): Promise<Map<string, ListedUser>> {
  const keys = [...new Set(nameKeys)];
  const found = new Map<string, ListedUser>();
  if (keys.length === 0) return found;
  if (keys.length > MAX_BATCH_KEYS) throw new RangeError("too many keys");
  const out = await db.send(
    new BatchGetCommand({
      RequestItems: {
        [TABLES.users]: {
          Keys: keys.map((name_key) => ({ name_key })),
          ProjectionExpression: "name_key, user_id, display_name",
        },
      },
    }),
  );
  if (out.UnprocessedKeys && Object.keys(out.UnprocessedKeys).length > 0) {
    // 容量超過の症状。呼び出し側が name で見分けて 503 にする(メッセージは見ない)。
    const err = new Error("batch get left unprocessed keys");
    err.name = "UnprocessedKeysError";
    throw err;
  }
  for (const row of out.Responses?.[TABLES.users] ?? []) {
    found.set(String(row["name_key"]), {
      user_id: String(row["user_id"]),
      display_name: String(row["display_name"]),
    });
  }
  return found;
}
