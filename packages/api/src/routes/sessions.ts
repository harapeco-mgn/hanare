import { RULE_VERSION } from "@hanare/rules";
import type { Hono } from "hono";
import { isConditionalCheckFailed, type Db } from "../db/client";
import { createSession } from "../db/sessions";
import { logEvent, type LogSink } from "../log";

export interface SessionsDeps {
  db: () => Db;
  nowMs: () => number;
  newSeed: () => number;
  newSessionId: (nowMs: number) => string;
  log: LogSink;
}

const MAX_ATTEMPTS = 3;

// 遊び始め。リクエスト本文は読まない(モードも種も、決めるのはサーバーだけ)。
// 種は応答にだけ載せ、ログには出さない。
export function mountSessions(app: Hono, deps: SessionsDeps): void {
  app.post("/sessions", async (c) => {
    const nowMs = deps.nowMs();
    const nowSec = Math.floor(nowMs / 1000);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const seed = deps.newSeed();
      const sessionId = deps.newSessionId(nowMs);
      try {
        await createSession(deps.db(), { sessionId, seed, ruleVersion: RULE_VERSION, nowSec });
      } catch (e) {
        // ID の衝突だけは引き直す。それ以外は中身を出さずに 500。
        if (isConditionalCheckFailed(e)) continue;
        logEvent(deps.log, "error", "session_create_failed", { error: e });
        return c.json({ error: "internal" }, 500);
      }
      logEvent(deps.log, "info", "session_created", { session_id: sessionId });
      c.header("Cache-Control", "no-store");
      return c.json({ session_id: sessionId, seed }, 201);
    }
    logEvent(deps.log, "error", "session_id_collision", { attempts: MAX_ATTEMPTS });
    return c.json({ error: "internal" }, 500);
  });
}
