import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  BatchWriteCommand,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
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

// 本物が予約語として弾く語のうち、この API で踏みそうなもの(全部ではない)。
const RESERVED = new Set([
  "STATUS",
  "NAME",
  "KEY",
  "HASH",
  "VALUE",
  "VALUES",
  "LEVEL",
  "DATA",
  "TIMESTAMP",
  "USER",
  "SESSION",
  "COUNT",
  "SOURCE",
  "STATE",
  "TYPE",
  "ZONE",
  "DATE",
  "YEAR",
  "MONTH",
  "DAY",
  "HOUR",
  "MINUTE",
  "SECOND",
  "TOKEN",
  "PASSWORD",
  "ROLE",
  "COMMENT",
  "LOCATION",
]);
const KEYWORDS = new Set([
  "SET",
  "ADD",
  "REMOVE",
  "DELETE",
  "AND",
  "OR",
  "NOT",
  "BETWEEN",
  "IN",
  "ATTRIBUTE_EXISTS",
  "ATTRIBUTE_NOT_EXISTS",
  "BEGINS_WITH",
  "CONTAINS",
]);

interface ExprInput {
  ConditionExpression?: string;
  UpdateExpression?: string;
  KeyConditionExpression?: string;
  ProjectionExpression?: string;
  FilterExpression?: string;
  ExpressionAttributeNames?: Record<string, string>;
  ExpressionAttributeValues?: Record<string, unknown>;
}

// 本物だけが弾く式の誤りを、偽物でも例外にする:
// 予約語の直書き、未定義のプレースホルダ、使っていないプレースホルダ。
function validateExpressions(i: ExprInput): void {
  const used = new Set<string>();
  const exprs = [
    i.ConditionExpression,
    i.UpdateExpression,
    i.KeyConditionExpression,
    i.ProjectionExpression,
    i.FilterExpression,
  ];
  for (const e of exprs) {
    if (!e) continue;
    for (const m of e.matchAll(/[#:]\w+/g)) used.add(m[0]);
    for (const m of e.replace(/[#:]\w+/g, " ").matchAll(/[A-Za-z_]\w*/g)) {
      const up = m[0].toUpperCase();
      if (RESERVED.has(up) && !KEYWORDS.has(up)) {
        throw new Error(`reserved word used directly: ${m[0]}`);
      }
    }
  }
  const declared = [
    ...Object.keys(i.ExpressionAttributeNames ?? {}),
    ...Object.keys(i.ExpressionAttributeValues ?? {}),
  ];
  for (const d of declared) if (!used.has(d)) throw new Error(`unused placeholder: ${d}`);
  for (const u of used) if (!declared.includes(u)) throw new Error(`undefined placeholder: ${u}`);
}

// 本物と同じく、文字列は UTF-8 のバイト順で比べる。型が違う比較は false。
function compare(a: unknown, b: unknown): number | undefined {
  if (typeof a === "number" && typeof b === "number") return a === b ? 0 : a < b ? -1 : 1;
  if (typeof a === "string" && typeof b === "string") {
    return Math.sign(Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  }
  return undefined;
}

function test(op: string, actual: unknown, expected: unknown): boolean {
  const c = compare(actual, expected);
  if (c === undefined) return op === "<>" && actual !== undefined;
  switch (op) {
    case "=":
      return c === 0;
    case "<>":
      return c !== 0;
    case "<":
      return c < 0;
    case "<=":
      return c <= 0;
    case ">":
      return c > 0;
    default:
      return c >= 0;
  }
}

const TERM = /^(\S+?)\s*(<>|<=|>=|=|<|>)\s*(:\w+)$/;

// 使っている範囲の ConditionExpression だけを解釈する:
//   attribute_not_exists(x) / attribute_exists(x) / a <op> :v を AND / OR でつないだもの
//   (括弧なし。AND が OR より強く結び付く)。
function checkCondition(
  expr: string | undefined,
  item: Item | undefined,
  names: Names,
  values: Values,
): boolean {
  if (!expr) return true;
  return expr.split(/\s+OR\s+/).some((group) => checkAnd(group, item, names, values));
}

function checkAnd(expr: string, item: Item | undefined, names: Names, values: Values): boolean {
  return expr.split(/\s+AND\s+/).every((term) => {
    const fn = /^attribute_(not_exists|exists)\((\S+)\)$/.exec(term.trim());
    if (fn) {
      const has = item !== undefined && resolve(fn[2]!, names) in item;
      return fn[1] === "exists" ? has : !has;
    }
    const cmp = TERM.exec(term.trim());
    if (!cmp) throw new Error(`unsupported condition: ${term}`);
    const actual = item?.[resolve(cmp[1]!, names)];
    if (actual === undefined) return false;
    return test(cmp[2]!, actual, values?.[cmp[3]!]);
  });
}

function fail(): never {
  throw new ConditionalCheckFailedException({
    message: "The conditional request failed",
    $metadata: {},
  });
}

// 使っている範囲の UpdateExpression だけを解釈する:
//   SET a = :v, b = b + :w / ADD a :v
function applyUpdate(item: Item, expr: string, names: Names, values: Values): void {
  for (const m of expr.matchAll(/\b(SET|ADD)\s+((?:(?!\b(?:SET|ADD)\b).)+)/g)) {
    for (const part of m[2]!.split(",")) {
      if (m[1] === "SET") {
        const [lhs, rhs] = part.split("=").map((s) => s.trim());
        const key = resolve(lhs!, names);
        const sum = /^(\S+)\s*\+\s*(\S+)$/.exec(rhs!);
        item[key] = sum
          ? ((item[resolve(sum[1]!, names)] as number | undefined) ?? 0) +
            (values?.[sum[2]!] as number)
          : values?.[rhs!];
      } else {
        const [lhs, rhs] = part.trim().split(/\s+/);
        const key = resolve(lhs!, names);
        item[key] = ((item[key] as number | undefined) ?? 0) + (values?.[rhs!] as number);
      }
    }
  }
}

function project(row: Item, expr: string | undefined, names: Names): Item {
  if (!expr) return structuredClone(row);
  const out: Item = {};
  for (const a of expr.split(",").map((s) => resolve(s.trim(), names))) {
    if (a in row) out[a] = structuredClone(row[a]);
  }
  return out;
}

// DynamoDB の代わりに使うインメモリの偽物。条件付き書き込みの挙動を再現する。
// queryPageSize: Query が 1 回で評価する件数の上限(本物の 1MB の頁に当たる。フィルタの前に数える)。
export function createMemoryDb(
  options: { queryPageSize?: number } = {},
): Db & { tables: Map<string, Map<string, Item>> } {
  const tables = new Map<string, Map<string, Item>>();
  const table = (name: string): Map<string, Item> => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = new Map()));
    return t;
  };

  const send = async (command: unknown): Promise<unknown> => {
    const input = (command as { input?: ExprInput }).input;
    if (input) validateExpressions(input);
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
      const { TableName, Key, ProjectionExpression, ExpressionAttributeNames } = command.input;
      const found = table(TableName!).get(String(Key![KEYS[TableName!]!]));
      return {
        Item: found ? project(found, ProjectionExpression, ExpressionAttributeNames) : undefined,
      };
    }
    if (command instanceof BatchGetCommand) {
      // 本物の制約を再現する: 1 回 100 キーまで、同じキーの重複は不可。未処理は返さない。
      const responses: Record<string, Item[]> = {};
      let total = 0;
      for (const [name, req] of Object.entries(command.input.RequestItems!)) {
        validateExpressions(req as ExprInput);
        const keyName = KEYS[name]!;
        const seen = new Set<string>();
        const items: Item[] = [];
        for (const key of req.Keys!) {
          const id = String(key[keyName]);
          if (seen.has(id)) throw new Error("duplicate keys in batch get");
          seen.add(id);
          total++;
          const found = table(name).get(id);
          if (found)
            items.push(project(found, req.ProjectionExpression, req.ExpressionAttributeNames));
        }
        responses[name] = items;
      }
      if (total > 100) throw new Error("too many keys in batch get");
      return { Responses: responses, UnprocessedKeys: {} };
    }
    if (command instanceof DeleteCommand) {
      const i = command.input;
      const t = table(i.TableName!);
      const id = String(i.Key![KEYS[i.TableName!]!]);
      if (
        !checkCondition(
          i.ConditionExpression,
          t.get(id),
          i.ExpressionAttributeNames,
          i.ExpressionAttributeValues,
        )
      )
        fail();
      t.delete(id);
      return {};
    }
    if (command instanceof BatchWriteCommand) {
      // 本物の制約を再現する: 1 回 25 件まで、同じキーの重複は不可。存在しない行の削除は成功。
      // 条件は付けられない。未処理は返さない(容量超過は呼び出し側のテストで差し込む)。
      let total = 0;
      for (const [name, reqs] of Object.entries(command.input.RequestItems!)) {
        const keyName = KEYS[name]!;
        const seen = new Set<string>();
        for (const r of reqs) {
          total++;
          const del = (r as { DeleteRequest?: { Key: Item } }).DeleteRequest;
          if (!del) throw new Error("unsupported batch write request");
          const id = String(del.Key[keyName]);
          if (seen.has(id)) throw new Error("duplicate keys in batch write");
          seen.add(id);
        }
      }
      if (total < 1 || total > 25) throw new Error("batch write must have 1 to 25 requests");
      for (const [name, reqs] of Object.entries(command.input.RequestItems!)) {
        for (const r of reqs) {
          const del = (r as { DeleteRequest: { Key: Item } }).DeleteRequest;
          table(name).delete(String(del.Key[KEYS[name]!]));
        }
      }
      return { UnprocessedItems: {} };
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
      const attrs =
        i.ReturnValues === "UPDATED_NEW"
          ? changed
          : i.ReturnValues === "ALL_NEW"
            ? structuredClone(next)
            : undefined;
      return { Attributes: attrs };
    }
    if (command instanceof QueryCommand) {
      const i = command.input;
      if (i.IndexName !== RANKING_INDEX) throw new Error("unsupported index");
      const names = i.ExpressionAttributeNames;
      const values = i.ExpressionAttributeValues;
      // KeyConditionExpression: 先頭は board = :v(GSI のハッシュキー)、続けて rank_key の範囲条件。
      const terms = (i.KeyConditionExpression ?? "")
        .split(/\s+AND\s+/)
        .map((t) => TERM.exec(t.trim()));
      if (terms.some((t) => !t)) throw new Error("unsupported key condition");
      const [hash, ...range] = terms as RegExpExecArray[];
      if (resolve(hash![1]!, names) !== "board" || hash![2] !== "=") {
        throw new Error("key condition must start with board = :v");
      }
      for (const r of range) {
        if (resolve(r[1]!, names) !== "rank_key") throw new Error("unsupported range key");
      }
      const rows = [...table(i.TableName!).values()]
        .filter((r) => typeof r["rank_key"] === "string")
        .filter((r) => test("=", r["board"], values?.[hash![3]!]))
        .filter((r) => range.every((t) => test(t[2]!, r["rank_key"], values?.[t[3]!])))
        .sort((a, b) => compare(a["rank_key"], b["rank_key"])!);
      if (i.ScanIndexForward === false) rows.reverse();
      // 頁: ExclusiveStartKey の次から、Limit(無ければ queryPageSize)件を評価し、そのあとでフィルタする。
      const startId = i.ExclusiveStartKey?.["session_id"];
      const from =
        startId === undefined ? 0 : rows.findIndex((r) => r["session_id"] === startId) + 1;
      const size = i.Limit ?? options.queryPageSize ?? Infinity;
      const page = rows.slice(from, from + size);
      const hasMore = from + size < rows.length;
      const kept = page.filter((r) => checkCondition(i.FilterExpression, r, names, values));
      const last = page[page.length - 1];
      return {
        Items: kept.map((r) => project(r, i.ProjectionExpression, names)),
        ...(hasMore && last
          ? {
              LastEvaluatedKey: {
                session_id: last["session_id"],
                board: last["board"],
                rank_key: last["rank_key"],
              },
            }
          : {}),
      };
    }
    throw new Error("unsupported command");
  };

  return { send, tables } as unknown as Db & { tables: Map<string, Map<string, Item>> };
}
