import { RULE_VERSION } from "@hanare/rules";
import { Hono } from "hono";
import { createDb, type Db } from "./db/client";
import { newSeed, newSessionId } from "./ids";
import type { LogSink } from "./log";
import { mountSessions, type SessionsDeps } from "./routes/sessions";

export type AppDeps = Partial<Omit<SessionsDeps, "db">> & { db?: Db };

export function createApp(deps: AppDeps = {}): Hono {
  const app = new Hono();

  // DB は使うときまで作らない(/health だけなら AWS の設定が要らない)。
  let db: Db | undefined = deps.db;
  const log: LogSink = deps.log ?? ((line) => console.log(line));

  app.get("/health", (c) => c.json({ ok: true, ruleVersion: RULE_VERSION }));
  mountSessions(app, {
    db: () => (db ??= createDb()),
    nowMs: deps.nowMs ?? (() => Date.now()),
    newSeed: deps.newSeed ?? newSeed,
    newSessionId: deps.newSessionId ?? ((ms) => newSessionId(ms)),
    log,
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  return app;
}
