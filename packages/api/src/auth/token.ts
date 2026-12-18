import { createHmac, timingSafeEqual } from "node:crypto";

// 署名付きトークン(JWT などの依存を増やさず、Node 標準の HMAC-SHA256 だけで作る)。
//
// 形式: <payload(base64url の JSON)>.<署名(base64url。payload の文字列そのものへの HMAC-SHA256)>
// payload: { sub: user_id, iat: 発行(秒), exp: 期限(秒) }
// アルゴリズムは固定(ヘッダを持たないので、alg の差し替え攻撃の余地がない)。
// 無効化の仕組みは持たない(ステートレス)。ログアウトはクッキーを消すだけで、盗まれたトークンは期限まで有効。
// そのぶん期限は短めの 7 日(仮)にしている。

export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
// 発行側と検証側の時計のずれの許容。iat がこれより先なら拒否する。
const CLOCK_SKEW_SECONDS = 60;
// これより短い鍵は使わない(HMAC-SHA256 のブロックに対して十分な 256 ビット)。
export const MIN_KEY_BYTES = 32;

function mac(payload: string, key: Uint8Array): Buffer {
  return createHmac("sha256", key).update(payload).digest();
}

export function issueToken(userId: string, key: Uint8Array, nowSec: number): string {
  if (key.length < MIN_KEY_BYTES) throw new Error("signing key too short");
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, iat: nowSec, exp: nowSec + TOKEN_TTL_SECONDS }),
  ).toString("base64url");
  return `${payload}.${mac(payload, key).toString("base64url")}`;
}

// 正しければ user_id、それ以外(形式不正・署名不一致・期限切れ・未来の iat)は undefined。例外にしない。
export function verifyToken(token: string, key: Uint8Array, nowSec: number): string | undefined {
  if (key.length < MIN_KEY_BYTES) return undefined;
  const parts = token.split(".");
  if (parts.length !== 2) return undefined;
  const [payload, sig] = parts as [string, string];
  // 署名は先に検証する(壊れた payload を JSON として読む前に捨てる)。
  const given = Buffer.from(sig, "base64url");
  const expected = mac(payload, key);
  // 長さが違うと timingSafeEqual が例外になる。長さは公開された固定値なので先に弾いてよい。
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  // base64url の別表記(末尾の余り bit など)を同じ署名として通さない。
  if (given.toString("base64url") !== sig) return undefined;

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (claims === null || typeof claims !== "object" || Array.isArray(claims)) return undefined;
  const { sub, iat, exp } = claims as Record<string, unknown>;
  if (typeof sub !== "string" || sub === "") return undefined;
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp)) return undefined;
  const issued = iat as number;
  const expires = exp as number;
  if (issued > nowSec + CLOCK_SKEW_SECONDS) return undefined;
  if (expires - issued > TOKEN_TTL_SECONDS) return undefined;
  if (expires <= nowSec) return undefined;
  return sub;
}
