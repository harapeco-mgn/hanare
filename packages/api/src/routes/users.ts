import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { hashRecoveryCode } from "../auth/recovery-code";
import { validateDisplayName, validatePassword } from "../auth/name-rules";
import { hashPassword, type ScryptParams } from "../auth/secret-hash";
import type { Db } from "../db/client";
import { createUser, getUserByName, NameTakenError } from "../db/users";
import { logEvent, type LogSink } from "../log";

export interface UsersDeps {
  db: () => Db;
  nowMs: () => number;
  newUserId: (nowMs: number) => string;
  newRecoveryCode: () => string;
  nameBlocklist: readonly string[];
  // テストで軽いパラメータを入れるため。未指定なら本番の値。
  scryptParams?: ScryptParams;
  log: LogSink;
}

export const MAX_BODY_BYTES = 2048;

// 登録。名前とパスワードだけを受け取る(メールアドレスなどは読まない)。
// 復旧コードの平文は、この応答に一度だけ載る。保存するのはハッシュだけで、取得 API は無い。
// 入力不正の応答は、どの項目が悪いかのコードだけ(入力値は返さない・ログにも出さない)。
export function mountUsers(app: Hono, deps: UsersDeps): void {
  app.post(
    "/users",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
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
      const input = body as Record<string, unknown>;
      const name = validateDisplayName(input["name"], deps.nameBlocklist);
      if (!name.ok) return c.json({ error: name.problem }, 400);
      const password = input["password"];
      if (!validatePassword(password)) return c.json({ error: "invalid_password" }, 400);

      // 重複は scrypt を走らせる前に弾く(同名の連打で CPU を使わせない)。
      // 競合(同時登録)は createUser の条件付き書き込みが守る。
      try {
        if (await getUserByName(deps.db(), name.name)) return c.json({ error: "name_taken" }, 409);
      } catch (e) {
        logEvent(deps.log, "error", "user_register_failed", { error: e });
        return c.json({ error: "internal" }, 500);
      }

      const nowMs = deps.nowMs();
      const userId = deps.newUserId(nowMs);
      const recoveryCode = deps.newRecoveryCode();
      try {
        const [passwordHash, recoveryHash] = await Promise.all([
          hashPassword(password, deps.scryptParams),
          hashRecoveryCode(recoveryCode, deps.scryptParams),
        ]);
        const user = await createUser(deps.db(), {
          userId,
          displayName: name.name,
          passwordHash,
          recoveryHash,
          createdAt: new Date(nowMs),
        });
        logEvent(deps.log, "info", "user_registered", { user_id: user.user_id });
        c.header("Cache-Control", "no-store");
        return c.json(
          { user_id: user.user_id, display_name: user.display_name, recovery_code: recoveryCode },
          201,
        );
      } catch (e) {
        if (e instanceof NameTakenError) return c.json({ error: "name_taken" }, 409);
        logEvent(deps.log, "error", "user_register_failed", { error: e });
        return c.json({ error: "internal" }, 500);
      }
    },
  );
}
