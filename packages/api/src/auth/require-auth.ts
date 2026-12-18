import type { Context, MiddlewareHandler } from "hono";
import { readSessionCookie } from "./cookie";
import type { GetSigningKey } from "./signing-key";
import { verifyToken } from "./token";

export interface AuthCheckDeps {
  nowMs: () => number;
  getSigningKey: GetSigningKey;
}

// クッキーのトークンを検証して user_id を返す。無い・不正・期限切れは undefined。
// 鍵が取れないときは例外(呼び出し側で 500 にする)。
export async function authenticate(c: Context, deps: AuthCheckDeps): Promise<string | undefined> {
  const token = readSessionCookie(c);
  if (token === undefined) return undefined;
  const key = await deps.getSigningKey();
  return verifyToken(token, key, Math.floor(deps.nowMs() / 1000));
}

export type AuthEnv = { Variables: { userId: string } };

// ログインが要るルートに付ける。通ったら c.get("userId") で user_id が読める。
//   app.post("/scores", requireAuth(deps), (c) => { const userId = c.get("userId"); ... })
// 認証に失敗したら 401 { error: "unauthorized" }。
export function requireAuth(deps: AuthCheckDeps): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    let userId: string | undefined;
    try {
      userId = await authenticate(c, deps);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    if (userId === undefined) {
      c.header("Cache-Control", "no-store");
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("userId", userId);
    await next();
  };
}
