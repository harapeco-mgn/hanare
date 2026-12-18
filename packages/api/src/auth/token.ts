import { createHmac, timingSafeEqual } from "node:crypto";

// 署名付きトークン(JWT などの依存を増やさず、Node 標準の HMAC-SHA256 だけで作る)。
//
// 形式: <payload(base64url の JSON)>.<署名(base64url。payload の文字列そのものへの HMAC-SHA256)>
// payload: { sub: user_id, nk: name_key, ver: session_version, iat: 発行(秒), exp: 期限(秒) }
// アルゴリズムは固定(ヘッダを持たないので、alg の差し替え攻撃の余地がない)。
// 署名と期限だけを見るのがこの層。無効化は呼び出し側(requireAuth)が users 行を読み、
// `ver` が現在の session_version と一致するかで行う(復旧・パスワード変更で ver を上げると、発行済みは全て失効)。
// users の主キーは name_key なので、行を引けるように nk を入れている(名前は公開情報で秘密ではない)。
// `ver` の無い旧形式は拒否する。

export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
// 発行側と検証側の時計のずれの許容。iat がこれより先なら拒否する。
const CLOCK_SKEW_SECONDS = 60;
// これより短い鍵は使わない(HMAC-SHA256 のブロックに対して十分な 256 ビット)。
export const MIN_KEY_BYTES = 32;

function mac(payload: string, key: Uint8Array): Buffer {
  return createHmac("sha256", key).update(payload).digest();
}

export interface TokenClaims {
  userId: string;
  nameKey: string;
  // 発行時点の session_version。
  ver: number;
}

// name_key は 50 コードポイント以内(toNameKey)。UTF-8 でも収まる余裕のある上限。
const NAME_KEY_MAX_LENGTH = 400;

export function issueToken(claims: TokenClaims, key: Uint8Array, nowSec: number): string {
  if (key.length < MIN_KEY_BYTES) throw new Error("signing key too short");
  const payload = Buffer.from(
    JSON.stringify({
      sub: claims.userId,
      nk: claims.nameKey,
      ver: claims.ver,
      iat: nowSec,
      exp: nowSec + TOKEN_TTL_SECONDS,
    }),
  ).toString("base64url");
  return `${payload}.${mac(payload, key).toString("base64url")}`;
}

// 正しければ中身、それ以外(形式不正・署名不一致・期限切れ・未来の iat・旧形式)は undefined。例外にしない。
export function verifyToken(
  token: string,
  key: Uint8Array,
  nowSec: number,
): TokenClaims | undefined {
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
  const { sub, nk, ver, iat, exp } = claims as Record<string, unknown>;
  if (typeof sub !== "string" || sub === "") return undefined;
  if (typeof nk !== "string" || nk === "" || nk.length > NAME_KEY_MAX_LENGTH) return undefined;
  if (!Number.isSafeInteger(ver) || (ver as number) < 0) return undefined;
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp)) return undefined;
  const issued = iat as number;
  const expires = exp as number;
  if (issued > nowSec + CLOCK_SKEW_SECONDS) return undefined;
  if (expires - issued > TOKEN_TTL_SECONDS) return undefined;
  if (expires <= nowSec) return undefined;
  return { userId: sub, nameKey: nk, ver: ver as number };
}
