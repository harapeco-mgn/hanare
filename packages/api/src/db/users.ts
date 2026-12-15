import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { isConditionalCheckFailed, type Db } from "./client";
import { LOGIN_LOCK_SECONDS, LOGIN_MAX_FAILURES, TABLES } from "./config";

export interface UserItem {
  name_key: string;
  user_id: string;
  display_name: string;
  password_hash: string;
  recovery_hash: string;
  failed_count: number;
  locked_until: number;
  created_at: string;
}

export class NameTakenError extends Error {
  constructor() {
    super("name already taken");
    this.name = "NameTakenError";
  }
}

// 重複判定用に、全角半角と大文字小文字をそろえる。
export function toNameKey(displayName: string): string {
  return displayName.normalize("NFKC").toLowerCase();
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
): Promise<UserItem> {
  const item: UserItem = {
    name_key: toNameKey(input.displayName),
    user_id: input.userId,
    display_name: input.displayName,
    password_hash: input.passwordHash,
    recovery_hash: input.recoveryHash,
    failed_count: 0,
    locked_until: 0,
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
  return item;
}

export async function getUserByName(db: Db, displayName: string): Promise<UserItem | undefined> {
  const out = await db.send(
    new GetCommand({ TableName: TABLES.users, Key: { name_key: toNameKey(displayName) } }),
  );
  return out.Item as UserItem | undefined;
}

export function isLocked(user: Pick<UserItem, "locked_until">, nowSec: number): boolean {
  return user.locked_until > nowSec;
}

// ログイン失敗を 1 つ数える。上限に達したらロックの期限を入れる。
export async function recordLoginFailure(
  db: Db,
  nameKey: string,
  nowSec: number,
): Promise<{ failedCount: number; locked: boolean }> {
  const out = await db.send(
    new UpdateCommand({
      TableName: TABLES.users,
      Key: { name_key: nameKey },
      UpdateExpression: "ADD failed_count :one",
      ConditionExpression: "attribute_exists(name_key)",
      ExpressionAttributeValues: { ":one": 1 },
      ReturnValues: "UPDATED_NEW",
    }),
  );
  const failedCount = Number(out.Attributes?.["failed_count"] ?? 0);
  const locked = failedCount >= LOGIN_MAX_FAILURES;
  if (locked) {
    await db.send(
      new UpdateCommand({
        TableName: TABLES.users,
        Key: { name_key: nameKey },
        UpdateExpression: "SET locked_until = :until",
        ExpressionAttributeValues: { ":until": nowSec + LOGIN_LOCK_SECONDS },
      }),
    );
  }
  return { failedCount, locked };
}

export async function resetLoginFailures(db: Db, nameKey: string): Promise<void> {
  await db.send(
    new UpdateCommand({
      TableName: TABLES.users,
      Key: { name_key: nameKey },
      UpdateExpression: "SET failed_count = :zero, locked_until = :zero",
      ExpressionAttributeValues: { ":zero": 0 },
    }),
  );
}
