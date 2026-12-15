import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { Db } from "./client";
import { RANKING_INDEX, TABLES } from "./config";

type Item = Record<string, unknown>;
type Names = Record<string, string> | undefined;
type Values = Record<string, unknown> | undefined;

const KEYS: Record<string, string> = {
  [TABLES.sessions]: "session_id",
  [TABLES.scores]: "session_id",
  [TABLES.users]: "name_key",
};

function resolve(token: string, names: Names): string {
  return token.startsWith("#") ? (names?.[token] ?? token) : token;
}

// 使っている範囲の ConditionExpression だけを解釈する:
//   attribute_not_exists(x) / attribute_exists(x) / a = :v / a > :v を AND でつないだもの。
function checkCondition(
  expr: string | undefined,
  item: Item | undefined,
  names: Names,
  values: Values,
): boolean {
  if (!expr) return true;
  return expr.split(/\s+AND\s+/).every((term) => {
    const fn = /^attribute_(not_exists|exists)\((\S+)\)$/.exec(term.trim());
    if (fn) {
      const has = item !== undefined && resolve(fn[2]!, names) in item;
      return fn[1] === "exists" ? has : !has;
    }
    const cmp = /^(\S+)\s*(=|>)\s*(:\w+)$/.exec(term.trim());
    if (!cmp) throw new Error(`unsupported condition: ${term}`);
    const actual = item?.[resolve(cmp[1]!, names)];
    const expected = values?.[cmp[3]!];
    if (actual === undefined) return false;
    return cmp[2] === "=" ? actual === expected : (actual as number) > (expected as number);
  });
}

function fail(): never {
  throw new ConditionalCheckFailedException({
    message: "The conditional request failed",
    $metadata: {},
  });
}

// 使っている範囲の UpdateExpression だけを解釈する: SET a = :v, b = :w / ADD a :v
function applyUpdate(item: Item, expr: string, names: Names, values: Values): void {
  for (const m of expr.matchAll(/\b(SET|ADD)\s+((?:(?!\b(?:SET|ADD)\b).)+)/g)) {
    for (const part of m[2]!.split(",")) {
      if (m[1] === "SET") {
        const [lhs, rhs] = part.split("=").map((s) => s.trim());
        item[resolve(lhs!, names)] = values?.[rhs!];
      } else {
        const [lhs, rhs] = part.trim().split(/\s+/);
        const key = resolve(lhs!, names);
        item[key] = ((item[key] as number | undefined) ?? 0) + (values?.[rhs!] as number);
      }
    }
  }
}

// DynamoDB の代わりに使うインメモリの偽物。条件付き書き込みの挙動を再現する。
export function createMemoryDb(): Db & { tables: Map<string, Map<string, Item>> } {
  const tables = new Map<string, Map<string, Item>>();
  const table = (name: string): Map<string, Item> => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = new Map()));
    return t;
  };

  const send = async (command: unknown): Promise<unknown> => {
    if (command instanceof PutCommand) {
      const {
        TableName,
        Item,
        ConditionExpression,
        ExpressionAttributeNames,
        ExpressionAttributeValues,
      } = command.input;
      const t = table(TableName!);
      const id = String(Item![KEYS[TableName!]!]);
      if (
        !checkCondition(
          ConditionExpression,
          t.get(id),
          ExpressionAttributeNames,
          ExpressionAttributeValues,
        )
      )
        fail();
      t.set(id, structuredClone(Item!));
      return {};
    }
    if (command instanceof GetCommand) {
      const { TableName, Key } = command.input;
      const found = table(TableName!).get(String(Key![KEYS[TableName!]!]));
      return { Item: found ? structuredClone(found) : undefined };
    }
    if (command instanceof UpdateCommand) {
      const i = command.input;
      const t = table(i.TableName!);
      const id = String(i.Key![KEYS[i.TableName!]!]);
      const cur = t.get(id);
      if (
        !checkCondition(
          i.ConditionExpression,
          cur,
          i.ExpressionAttributeNames,
          i.ExpressionAttributeValues,
        )
      )
        fail();
      const next: Item = cur ?? { ...i.Key };
      const before = structuredClone(next);
      applyUpdate(
        next,
        i.UpdateExpression!,
        i.ExpressionAttributeNames,
        i.ExpressionAttributeValues,
      );
      t.set(id, next);
      const changed: Item = {};
      for (const k of Object.keys(next)) if (next[k] !== before[k]) changed[k] = next[k];
      return { Attributes: i.ReturnValues === "UPDATED_NEW" ? changed : undefined };
    }
    if (command instanceof QueryCommand) {
      const i = command.input;
      if (i.IndexName !== RANKING_INDEX) throw new Error("unsupported index");
      const board = i.ExpressionAttributeValues![":board"];
      const rows = [...table(i.TableName!).values()]
        .filter((r) => r["board"] === board && typeof r["rank_key"] === "string")
        .sort((a, b) => (a["rank_key"] as string).localeCompare(b["rank_key"] as string));
      if (i.ScanIndexForward === false) rows.reverse();
      return { Items: rows.slice(0, i.Limit).map((r) => structuredClone(r)) };
    }
    throw new Error("unsupported command");
  };

  return { send, tables } as unknown as Db & { tables: Map<string, Map<string, Item>> };
}
