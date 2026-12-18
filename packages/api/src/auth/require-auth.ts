import type { Context, MiddlewareHandler } from "hono";
import type { Db } from "../db/client";
import { getSessionState } from "../db/users";
import { readSessionCookie } from "./cookie";
import type { GetSigningKey } from "./signing-key";
import { verifyToken } from "./token";

export interface AuthCheckDeps {
  db: () => Db;
  nowMs: () => number;
  getSigningKey: GetSigningKey;
}

export interface Authenticated {
  userId: string;
  // users の主キー。scores に刻んで、ランキングが表示名を引けるようにする(公開情報で秘密ではない)。
  nameKey: string;
}

// クッキーのトークンを検証して user_id と name_key を返す。無い・不正・期限切れは undefined。
// 署名のあとで users 行を読み、ユーザーがいて、トークンの ver が session_version と一致することも確かめる
// (退会済み・存在しない・復旧で失効したトークンは undefined)。行は name_key で引き、user_id の一致も見る
// (退会後に同じ名前を別人が取っても通さない)。DB 1 読みで、無料枠に収まる。
// 鍵や DB が使えないときは例外(呼び出し側で 500 にする)。
export async function authenticate(
  c: Context,
  deps: AuthCheckDeps,
): Promise<Authenticated | undefined> {
  const token = readSessionCookie(c);
  if (token === undefined) return undefined;
  const key = await deps.getSigningKey();
  const claims = verifyToken(token, key, Math.floor(deps.nowMs() / 1000));
  if (claims === undefined) return undefined;
  const state = await getSessionState(deps.db(), claims.nameKey);
  if (state === undefined) return undefined;
  if (state.user_id !== claims.userId || state.session_version !== claims.ver) return undefined;
  return { userId: claims.userId, nameKey: claims.nameKey };
}

export type AuthEnv = { Variables: { userId: string; nameKey: string } };

// ログインが要るルートに付ける。通ったら c.get("userId") で user_id が読める。
//   app.post("/scores", requireAuth(deps), (c) => { const userId = c.get("userId"); ... })
// 認証に失敗したら 401 { error: "unauthorized" }。
export function requireAuth(deps: AuthCheckDeps): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    let who: Authenticated | undefined;
    try {
      who = await authenticate(c, deps);
    } catch {
      return c.json({ error: "internal" }, 500);
    }
    if (who === undefined) {
      c.header("Cache-Control", "no-store");
      return c.json({ error: "unauthorized" }, 401);
    }
    c.set("userId", who.userId);
    c.set("nameKey", who.nameKey);
    await next();
  };
}
