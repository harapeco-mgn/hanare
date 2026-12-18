import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { codePointLength, validatePassword } from "../auth/name-rules";
import { hashRecoveryCode, verifyRecoveryCode } from "../auth/recovery-code";
import { SCRYPT_PARAMS, hashPassword, type ScryptParams } from "../auth/secret-hash";
import type { Db } from "../db/client";
import { claimLoginAttempt, getLoginRecord, recoverPassword } from "../db/users";
import { logEvent, type LogSink } from "../log";
import { DUMMY_PASSWORD_HASH, invalidCredentials } from "./auth";

export interface RecoverDeps {
  db: () => Db;
  nowMs: () => number;
  newRecoveryCode: () => string;
  // テストで軽いパラメータを入れるため。未指定なら本番の値。
  scryptParams?: ScryptParams;
  log: LogSink;
}

export const RECOVER_MAX_BODY_BYTES = 2048;
const NAME_INPUT_MAX = 200;
// 復旧コードは書式を整えても 24 文字(ハイフン込み)。正規化の前に、余裕を見て 64 文字で止める。
export const RECOVERY_CODE_INPUT_MAX = 64;

// 復旧: 名前 + 復旧コード + 新しいパスワードで再設定する。
//
// 失敗の応答は /login と同じ 401 invalid_credentials 1 種類だけ(名前が無い / コードが違う / ロック中 /
// 同時に使われて負けた)。別名のコードにしないのは、区別できると名前の存在やロック状態が分かってしまうため。
// /login と同じ失敗カウンタを使う(name_key 単位)。照合の前に試行の枠を確保するので、同時に送っても
// 上限を超えて試せない。ロック中は復旧もできない(総当たりの窓を広げないため)。
//
// 成功したとき: パスワードと復旧コードを差し替え、session_version を +1 する(発行済みトークンは全て失効)。
// クッキーは発行しない。復旧は「アカウントを取られたかもしれない」場面で使うので、攻撃者のトークンを
// 失効させたうえで、新しいパスワードで本人にあらためてログインしてもらう方が安全。手間は 1 回のログインだけ。
// 新しい復旧コードの平文は、この応答に一度だけ載る(保存するのはハッシュだけ)。
export function mountRecover(app: Hono, deps: RecoverDeps): void {
  const targetParams = deps.scryptParams ?? SCRYPT_PARAMS;

  app.post(
    "/password/recover",
    bodyLimit({
      maxSize: RECOVER_MAX_BODY_BYTES,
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
      const name = input["name"];
      const code = input["recovery_code"];
      const newPassword = input["new_password"];
      if (
        typeof name !== "string" ||
        name.length > NAME_INPUT_MAX ||
        typeof code !== "string" ||
        codePointLength(code) > RECOVERY_CODE_INPUT_MAX ||
        !validatePassword(newPassword)
      ) {
        return c.json({ error: "invalid_body" }, 400);
      }

      try {
        const nowSec = Math.floor(deps.nowMs() / 1000);
        const record = await getLoginRecord(deps.db(), name);
        const claim = record
          ? await claimLoginAttempt(deps.db(), record.name_key, nowSec)
          : ({ found: false } as const);
        const allowed = claim.found && claim.allowed;

        // どの場合も scrypt を 1 回走らせる。応答時間で名前の有無・ロックを読ませない。
        const stored = record && claim.found ? record.recovery_hash : DUMMY_PASSWORD_HASH;
        const matched = await verifyRecoveryCode(code, stored);

        if (!(record && allowed && matched)) {
          logEvent(deps.log, "warn", "recover_failed", { reason: "invalid_credentials" });
          return invalidCredentials(c);
        }

        const newRecoveryCode = deps.newRecoveryCode();
        const [passwordHash, recoveryHash] = await Promise.all([
          hashPassword(newPassword, targetParams),
          hashRecoveryCode(newRecoveryCode, targetParams),
        ]);
        // 元の復旧ハッシュを条件にした 1 回の更新(同じコードの同時使用は 1 本しか通らない)。
        const done = await recoverPassword(
          deps.db(),
          record.name_key,
          record.recovery_hash,
          passwordHash,
          recoveryHash,
        );
        if (!done) {
          logEvent(deps.log, "warn", "recover_failed", { reason: "invalid_credentials" });
          return invalidCredentials(c);
        }

        logEvent(deps.log, "info", "recover_succeeded", { user_id: record.user_id });
        c.header("Cache-Control", "no-store");
        return c.json({ recovery_code: newRecoveryCode });
      } catch (e) {
        logEvent(deps.log, "error", "recover_error", { error: e });
        return c.json({ error: "internal" }, 500);
      }
    },
  );
}
