import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// 各関数が使うのは send だけ。テストでは同じ形のインメモリ実装に差し替える。
export type Db = Pick<DynamoDBDocumentClient, "send">;

export function createDb(client: DynamoDBClient = new DynamoDBClient({})): Db {
  return DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true },
  });
}

export function isConditionalCheckFailed(e: unknown): boolean {
  return e instanceof Error && e.name === "ConditionalCheckFailedException";
}
