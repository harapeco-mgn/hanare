import { RULE_VERSION } from "@hanare/rules";
import { Hono } from "hono";
import { createDb, type Db } from "./db/client";
import { newSeed, newSessionId } from "./ids";
import { logEvent, type LogSink } from "./log";
import { newRecoveryCode } from "./auth/recovery-code";
import { parseBlocklist } from "./auth/name-rules";
import { createSsmSigningKeyProvider, type GetSigningKey } from "./auth/signing-key";
import { mountAuth } from "./routes/auth";
import { mountRankings } from "./routes/rankings";
import { mountRecover } from "./routes/recover";
import { mountResult } from "./routes/result";
import { mountSessions, type SessionsDeps } from "./routes/sessions";
import { mountWithdraw } from "./routes/withdraw";
import { mountUsers, type UsersDeps } from "./routes/users";

export type AppDeps = Partial<Omit<SessionsDeps, "db">> &
  Partial<Pick<UsersDeps, "newUserId" | "newRecoveryCode" | "nameBlocklist" | "scryptParams">> & {
    db?: Db;
    // 署名の鍵。未指定なら SSM Parameter Store(環境変数 SESSION_KEY_PARAM のパラメータ名)から読む。
    getSigningKey?: GetSigningKey;
    // 退会のバッチ間の待ち。テストで即時にするため。
    sleep?: (ms: number) => Promise<void>;
  };

export function createApp(deps: AppDeps = {}): Hono {
  const app = new Hono();

  // DB は使うときまで作らない(/health だけなら AWS の設定が要らない)。
  let db: Db | undefined = deps.db;
  const log: LogSink = deps.log ?? ((line) => console.log(line));

  // 不適切な言葉の一覧は環境変数から(語はリポジトリに置かない)。未設定なら弾かないので、起動時に警告する。
  // 明示的に渡されたとき(テストなど)は警告しない。語そのものはログに出さない。
  const nameBlocklist = deps.nameBlocklist ?? parseBlocklist(process.env["NAME_BLOCKLIST"]);
  if (!deps.nameBlocklist && nameBlocklist.length === 0) {
    logEvent(log, "warn", "name_blocklist_empty");
  }

  const nowMs = deps.nowMs ?? (() => Date.now());
  const getSigningKey =
    deps.getSigningKey ??
    createSsmSigningKeyProvider({ paramName: process.env["SESSION_KEY_PARAM"] ?? "", nowMs });

  app.get("/health", (c) => c.json({ ok: true, ruleVersion: RULE_VERSION }));
  mountSessions(app, {
    db: () => (db ??= createDb()),
    nowMs: deps.nowMs ?? (() => Date.now()),
    newSeed: deps.newSeed ?? newSeed,
    newSessionId: deps.newSessionId ?? ((ms) => newSessionId(ms)),
    log,
  });
  mountUsers(app, {
    db: () => (db ??= createDb()),
    nowMs: deps.nowMs ?? (() => Date.now()),
    newUserId: deps.newUserId ?? ((ms) => newSessionId(ms)),
    newRecoveryCode: deps.newRecoveryCode ?? (() => newRecoveryCode()),
    nameBlocklist,
    ...(deps.scryptParams ? { scryptParams: deps.scryptParams } : {}),
    log,
  });
  mountAuth(app, {
    db: () => (db ??= createDb()),
    nowMs,
    getSigningKey,
    ...(deps.scryptParams ? { scryptParams: deps.scryptParams } : {}),
    log,
  });
  mountRecover(app, {
    db: () => (db ??= createDb()),
    nowMs,
    newRecoveryCode: deps.newRecoveryCode ?? (() => newRecoveryCode()),
    ...(deps.scryptParams ? { scryptParams: deps.scryptParams } : {}),
    log,
  });
  mountResult(app, {
    db: () => (db ??= createDb()),
    nowMs,
    getSigningKey,
    log,
  });
  mountWithdraw(app, {
    db: () => (db ??= createDb()),
    nowMs,
    getSigningKey,
    log,
    ...(deps.sleep ? { sleep: deps.sleep } : {}),
  });
  mountRankings(app, { db: () => (db ??= createDb()), nowMs, log });
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  return app;
}
