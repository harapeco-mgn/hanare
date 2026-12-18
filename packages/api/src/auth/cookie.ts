import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { TOKEN_TTL_SECONDS } from "./token";

// セッションのクッキー。実際の名前は `__Host-session`(hono の prefix: "host" が付ける)。
// `__Host-` 接頭辞は、ブラウザに「Secure で、Path=/ で、Domain 属性なし」でなければ受け付けない
// ことを強制してもらえる。画面と API は同じドメイン(CloudFront)なので Domain は要らず、
// 兄弟ドメインや http からの上書きを防げる(クッキー固定攻撃への備え)。
// SameSite=Lax: 他サイトからの POST にはクッキーが付かない。画面と API が同一サイトなので普通に付く。
// ログアウトの失効は、発行時と同じ属性で Max-Age=0 にする(属性が違うと別のクッキー扱いで消えないことがある)。
export const SESSION_COOKIE = "session";
export const SESSION_COOKIE_HEADER_NAME = "__Host-session";

const ATTRIBUTES = {
  prefix: "host",
  httpOnly: true,
  secure: true,
  sameSite: "Lax",
  path: "/",
} as const;

export function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE, token, { ...ATTRIBUTES, maxAge: TOKEN_TTL_SECONDS });
}

export function clearSessionCookie(c: Context): void {
  setCookie(c, SESSION_COOKIE, "", { ...ATTRIBUTES, maxAge: 0 });
}

export function readSessionCookie(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE, "host") || undefined;
}
