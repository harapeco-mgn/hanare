import { RULE_VERSION } from "@hanare/rules";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { PASSWORD_MAX, codePointLength } from "../auth/name-rules";
import { clearSessionCookie } from "../auth/cookie";
import { requireAuth } from "../auth/require-auth";
import { verifyPassword } from "../auth/secret-hash";
import type { GetSigningKey } from "../auth/signing-key";
import type { Db } from "../db/client";
import {
  DELETE_BATCH_SIZE,
  DeleteIncompleteError,
  boardsUpTo,
  deleteScoreBatch,
  findScoreIdsByUser,
} from "../db/scores";
import {
  claimLoginAttempt,
  deleteUser,
  getLoginRecordByKey,
  resetLoginFailures,
} from "../db/users";
import { logEvent, type LogSink } from "../log";
import { DUMMY_PASSWORD_HASH, invalidCredentials } from "./auth";

export interface WithdrawDeps {
  db: () => Db;
  nowMs: () => number;
  getSigningKey: GetSigningKey;
  log: LogSink;
  // バッチの間の待ち(容量を使い切らないため)。テストでは即時に返すものを渡す。
  sleep?: (ms: number) => Promise<void>;
}

export const WITHDRAW_MAX_BODY_BYTES = 2048;
// 1 回の要求で消すバッチ数の上限(= この数 × DELETE_BATCH_SIZE 件)。Lambda の実行時間と DynamoDB の
// 書き込み容量(scores と GSI は WCU 5 ずつ)を使い切らないための歯止め。超えたら 503 で、
// 同じ要求をもう一度送れば続きから進む(users 行が残っているので認証も通る)。
export const WITHDRAW_MAX_BATCHES = 10;
// バッチの間の待ち。1 件が最大 16KB(= 16 WCU)の log を持つので、10 件でも瞬間的に容量を超えうる。
export const WITHDRAW_BATCH_PAUSE_MS = 1000;
export const WITHDRAW_RETRY_AFTER_SECONDS = 5;

const THROTTLE_NAMES = new Set([
  "ProvisionedThroughputExceededException",
  "ThrottlingException",
  "RequestLimitExceeded",
]);

class BudgetExhausted extends Error {
  constructor() {
    super("batch budget exhausted");
    this.name = "BudgetExhausted";
  }
}

// 退会。本人確認のうえ、scores → users の順に消す(途中で止まっても users が残るので、再実行で続きから終わる)。
//
// 応答:
//   204  退会した(クッキーを失効させる)。既に消えていた行があっても同じ結果
//   401  unauthorized(未ログイン・退会済み・失効)/ invalid_credentials(パスワード違い・ロック中。区別しない)
//   413 / 415 / 400  本文の大きさ・種類・形
//   503  busy  容量や 1 回の上限のため途中までで止めた。Retry-After 秒後に同じ要求を再送すれば続く
//   500  internal
//
// 本人確認(設計書への追加):退会は取り返しがつかないので、トークンだけでは実行できないよう
// パスワードを本文で求める。試行は /login・復旧と同じカウンタで数え、照合の前に枠を確保する。
// 照合に成功したら、失敗の数えを戻してから消し始める(再実行のたびに数えが増えてロックされないように)。
//
// sessions は消さない。user_id による索引が無く(Scan は読み取り容量を食う)、TTL(24 時間)で消える。
// users 行が無くなるので、残っている user_id は誰にも結び付かない。
export function mountWithdraw(app: Hono, deps: WithdrawDeps): void {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  app.delete(
    "/me",
    requireAuth({ db: deps.db, nowMs: deps.nowMs, getSigningKey: deps.getSigningKey }),
    bodyLimit({
      maxSize: WITHDRAW_MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const userId = c.get("userId");
      const nameKey = c.get("nameKey");
      c.header("Cache-Control", "no-store");
      if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) {
        return c.json({ error: "unsupported_media_type" }, 415);
      }
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return c.json({ error: "invalid_body" }, 400);
      }
      const { password } = body as Record<string, unknown>;
      if (typeof password !== "string" || codePointLength(password) > PASSWORD_MAX) {
        return c.json({ error: "invalid_body" }, 400);
      }

      try {
        const nowSec = Math.floor(deps.nowMs() / 1000);
        const record = await getLoginRecordByKey(deps.db(), nameKey);
        const mine = record !== undefined && record.user_id === userId;
        const claim = mine
          ? await claimLoginAttempt(deps.db(), nameKey, nowSec)
          : ({ found: false } as const);
        const allowed = claim.found && claim.allowed;
        const stored = mine && claim.found ? record.password_hash : DUMMY_PASSWORD_HASH;
        const matched = await verifyPassword(password, stored);
        if (!(mine && allowed && matched)) {
          logEvent(deps.log, "warn", "withdraw_rejected", { reason: "invalid_credentials" });
          return invalidCredentials(c);
        }
        await resetLoginFailures(deps.db(), nameKey);

        // scores を先に。頁ごとの該当件数はまちまちなので、たまった session_id が 1 バッチ分になったら消す
        // (小さなバッチを何度も送って、上限と容量を無駄にしない)。通ったバッチ数が上限に達していて、
        // まだ残りがあるときは途中で止める。
        let batches = 0;
        let deleted = 0;
        let buffer: string[] = [];
        const flush = async (size: number): Promise<void> => {
          while (buffer.length >= size && buffer.length > 0) {
            if (batches >= WITHDRAW_MAX_BATCHES) throw new BudgetExhausted();
            if (batches > 0) await sleep(WITHDRAW_BATCH_PAUSE_MS);
            const chunk = buffer.slice(0, DELETE_BATCH_SIZE);
            await deleteScoreBatch(deps.db(), chunk, sleep);
            buffer = buffer.slice(chunk.length);
            batches++;
            deleted += chunk.length;
          }
        };
        for (const board of boardsUpTo("score_attack", RULE_VERSION)) {
          let startKey: Record<string, unknown> | undefined;
          do {
            const page = await findScoreIdsByUser(deps.db(), board, userId, startKey);
            buffer.push(...page.sessionIds);
            await flush(DELETE_BATCH_SIZE);
            startKey = page.nextKey;
          } while (startKey);
        }
        await flush(1);

        // users は最後。user_id が一致するときだけ消す(同時に 2 回来ても、先に消えていれば何もしない)。
        await deleteUser(deps.db(), nameKey, userId);

        clearSessionCookie(c);
        logEvent(deps.log, "info", "withdrawn", { user_id: userId, scores_deleted: deleted });
        return c.body(null, 204);
      } catch (e) {
        if (e instanceof BudgetExhausted || e instanceof DeleteIncompleteError || isThrottle(e)) {
          logEvent(deps.log, "warn", "withdraw_incomplete", { user_id: userId, error: e });
          c.header("Retry-After", String(WITHDRAW_RETRY_AFTER_SECONDS));
          return c.json({ error: "busy" }, 503);
        }
        logEvent(deps.log, "error", "withdraw_failed", { user_id: userId, error: e });
        return c.json({ error: "internal" }, 500);
      }
    },
  );
}

function isThrottle(e: unknown): boolean {
  return e instanceof Error && THROTTLE_NAMES.has(e.name);
}
