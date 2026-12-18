import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { PASSWORD_MAX, codePointLength } from "../auth/name-rules";
import { clearSessionCookie, setSessionCookie } from "../auth/cookie";
import {
  SCRYPT_PARAMS,
  hashPassword,
  needsRehash,
  verifyPassword,
  type ScryptParams,
} from "../auth/secret-hash";
import type { GetSigningKey } from "../auth/signing-key";
import { issueToken } from "../auth/token";
import type { Db } from "../db/client";
import {
  claimLoginAttempt,
  getLoginRecord,
  resetLoginFailures,
  updatePasswordHash,
} from "../db/users";
import { logEvent, type LogSink } from "../log";

export interface AuthDeps {
  db: () => Db;
  nowMs: () => number;
  getSigningKey: GetSigningKey;
  // テストで軽いパラメータを入れるため。未指定なら本番の値(再ハッシュの目標でもある)。
  scryptParams?: ScryptParams;
  log: LogSink;
}

export const LOGIN_MAX_BODY_BYTES = 2048;
// 名前の入力の上限(検証は DB 層の正規化に任せ、ここは巨大な入力を止めるだけ)。
const NAME_INPUT_MAX = 200;

// 名前が無いときに verifyPassword へ渡す保存形(本番のパラメータ・乱数のソルト・誰にも当たらない鍵)。
// 実在する名前と同じ重さの scrypt を走らせ、所要時間から名前の有無を読まれないようにする。
export const DUMMY_PASSWORD_HASH =
  "scrypt$N=32768,r=8,p=1$KLglmSiUTvvP764cVUoHow$fIz22gnlwiiBcdLAuw7QXqPuGBzoE1liSi0UJ18YsnuuYsrMFqUDeVNa1eMaUzXJHp9_LfPG_1_0UHU8iEsL9w";

// 失敗の応答は 1 種類だけ(401 + 同じ本文)。次のどれでも区別できないようにする:
//   名前が無い / パスワードが違う / ロック中。
// ロック中だけ 423 や Retry-After を返すと「その名前は存在する」と教えてしまうので、あえて同じ応答にする。
// (利用者にはロック中と分からないが、15 分待てば解ける。復旧 POST /password/recover も同じカウンタ・同じ応答。)
export function invalidCredentials(c: Context) {
  c.header("Cache-Control", "no-store");
  return c.json({ error: "invalid_credentials" }, 401);
}

export function mountAuth(app: Hono, deps: AuthDeps): void {
  const targetParams = deps.scryptParams ?? SCRYPT_PARAMS;

  app.post(
    "/login",
    bodyLimit({
      maxSize: LOGIN_MAX_BODY_BYTES,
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
      const { name, password } = body as Record<string, unknown>;
      // 形そのものが違うものだけ 400。名前が規則に合わない・パスワードが短いなどは、
      // 登録時の規則を教える必要がないので、通常の失敗(401)と同じ扱いにする。
      if (
        typeof name !== "string" ||
        name.length > NAME_INPUT_MAX ||
        typeof password !== "string" ||
        codePointLength(password) > PASSWORD_MAX
      ) {
        return c.json({ error: "invalid_body" }, 400);
      }

      try {
        // 鍵は先に取る(名前の有無にかかわらず同じ処理にそろえ、鍵が取れないだけで失敗を数えない)。
        let key: Uint8Array;
        try {
          key = await deps.getSigningKey();
        } catch (e) {
          logEvent(deps.log, "error", "login_key_unavailable", { error: e });
          return c.json({ error: "internal" }, 500);
        }

        const nowSec = Math.floor(deps.nowMs() / 1000);
        const record = await getLoginRecord(deps.db(), name);

        // 「ロックを読む → 照合 → 失敗を数える」だと、同時に送られた要求がみな未ロックを読んで
        // 5 回を超えて試せる。照合の前に試行を数えて枠を確保し、番号が上限を超えたら照合の結果を使わない。
        const claim = record
          ? await claimLoginAttempt(deps.db(), record.name_key, nowSec)
          : ({ found: false } as const);
        const allowed = claim.found && claim.allowed;

        // どの場合も scrypt を 1 回走らせる(名前が無い・ロック中でも)。応答時間で状態を読ませない。
        const stored = record && claim.found ? record.password_hash : DUMMY_PASSWORD_HASH;
        const matched = await verifyPassword(password, stored);

        if (!(record && allowed && matched)) {
          // 理由は 1 種類のコードだけ。名前・存在の有無・ロックの有無はログにも出さない。
          logEvent(deps.log, "warn", "login_failed", { reason: "invalid_credentials" });
          return invalidCredentials(c);
        }

        // 成功: 数えと期限を戻す(ロック判定の後で、成功したときだけ)。
        await resetLoginFailures(deps.db(), record.name_key);

        // 保存値のパラメータが本番より弱ければ、ここで強い値に保存し直す(拒否はしない:
        // 正しいパスワードの人を締め出さず、次回から強くなる)。失敗してもログインは通す。
        if (needsRehash(record.password_hash, targetParams)) {
          try {
            const upgraded = await hashPassword(password, targetParams);
            await updatePasswordHash(deps.db(), record.name_key, record.password_hash, upgraded);
          } catch (e) {
            logEvent(deps.log, "warn", "login_rehash_failed", { error: e });
          }
        }

        setSessionCookie(
          c,
          issueToken(
            {
              userId: record.user_id,
              nameKey: record.name_key,
              ver: record.session_version ?? 0,
            },
            key,
            nowSec,
          ),
        );
        c.header("Cache-Control", "no-store");
        logEvent(deps.log, "info", "login_succeeded", { user_id: record.user_id });
        return c.json({ user_id: record.user_id, display_name: record.display_name });
      } catch (e) {
        logEvent(deps.log, "error", "login_error", { error: e });
        return c.json({ error: "internal" }, 500);
      }
    },
  );

  // ログアウト。クッキーを失効させるだけ(ログイン済みかどうかは問わない。本文もないので Content-Type も問わない)。
  // この端末のトークンは期限まで有効なまま。盗まれた場合の失効は、復旧(session_version +1)で行う。
  app.post("/logout", (c) => {
    clearSessionCookie(c);
    c.header("Cache-Control", "no-store");
    return c.body(null, 204);
  });
}
