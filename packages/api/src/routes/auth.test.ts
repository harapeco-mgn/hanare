import { createHmac } from "node:crypto";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { verifyPassword } from "../auth/secret-hash";
import { requireAuth, type AuthEnv } from "../auth/require-auth";
import { TOKEN_TTL_SECONDS, issueToken } from "../auth/token";
import { LOGIN_LOCK_SECONDS } from "../db/config";
import type { Db } from "../db/client";
import { createMemoryDb } from "../db/memory";
import { createUser, getLoginRecord, recoverPassword } from "../db/users";
import { DUMMY_PASSWORD_HASH, LOGIN_MAX_BODY_BYTES } from "./auth";
import { SCRYPT_PARAMS, isVerifiable, needsRehash } from "../auth/secret-hash";

const T0 = 1_800_000_000_000;
const PW = "hunter2-hunter2";
const KEY = new Uint8Array(32).fill(5);
const KEY_B64 = Buffer.from(KEY).toString("base64");
const FAST = { N: 16, r: 8, p: 1 };

function setup(over: Partial<Parameters<typeof createApp>[0]> = {}) {
  const memory = createMemoryDb();
  const db = over.db ?? memory;
  const lines: string[] = [];
  const clock = { ms: T0 };
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => clock.ms,
    newUserId: () => `U${++n}`,
    newRecoveryCode: () => "ABCD-EFGH-JKMN-PQRS-TVWX",
    scryptParams: FAST,
    nameBlocklist: [],
    getSigningKey: async () => KEY,
    log: (l) => lines.push(l),
    ...over,
  });
  const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const register = (name = "Hanako", password = PW) => json("/users", { name, password });
  const login = (name: string, password: string) => json("/login", { name, password });
  return { app, db, memory, lines, clock, json, register, login };
}

function cookieOf(res: Response): string {
  return res.headers.get("set-cookie") ?? "";
}

describe("POST /login", () => {
  it("AC-1: 成功すると HttpOnly・Secure のクッキーが返る(本文にトークンは載せない)", async () => {
    const { register, login } = setup();
    await register();
    const res = await login("Hanako", PW);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ user_id: "U1", display_name: "Hanako" });
    const c = cookieOf(res);
    expect(c).toMatch(/^__Host-session=[\w-]+\.[\w-]+;/);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Path=/");
    expect(c).toContain(`Max-Age=${TOKEN_TTL_SECONDS}`);
    expect(c).not.toMatch(/Domain/i);
  });

  it("名前は登録時と同じ正規化で照合する(大文字小文字・全角半角)", async () => {
    const { register, login } = setup();
    await register("Hanako");
    expect((await login("ＨＡＮＡＫＯ", PW)).status).toBe(200);
    expect((await login("hanako", PW)).status).toBe(200);
  });

  it("発行されたクッキーで requireAuth を通れる", async () => {
    const { register, login, memory } = setup();
    const { app: guarded } = guardedApp(memory);
    await register();
    const res = await login("Hanako", PW);
    const cookie = cookieOf(res).split(";")[0]!;
    const ok = await guarded.request("/me", { headers: { cookie } });
    expect(await ok.json()).toEqual({ user_id: "U1" });
  });

  function guardedApp(db: Db) {
    const app = new Hono<AuthEnv>();
    app.get(
      "/me",
      requireAuth({ db: () => db, nowMs: () => T0, getSigningKey: async () => KEY }),
      (c) => c.json({ user_id: c.get("userId") }),
    );
    return { app };
  }

  it("AC-2: 5 回続けて失敗すると、正しいパスワードでも拒否。15 分後に解ける", async () => {
    const { register, login, clock } = setup();
    await register();
    for (let i = 0; i < 5; i++) expect((await login("Hanako", "wrong-password")).status).toBe(401);
    // 6 回目(正しい)は拒否
    expect((await login("Hanako", PW)).status).toBe(401);
    // ロック中の試行は期限を延ばさない
    clock.ms = T0 + (LOGIN_LOCK_SECONDS - 1) * 1000;
    expect((await login("Hanako", PW)).status).toBe(401);
    clock.ms = T0 + LOGIN_LOCK_SECONDS * 1000;
    expect((await login("Hanako", PW)).status).toBe(200);
  });

  it("4 回失敗したあとの 5 回目は、正しければ通る(実質 4 回に減らない)", async () => {
    const { register, login } = setup();
    await register();
    for (let i = 0; i < 4; i++) await login("Hanako", "wrong-password");
    expect((await login("Hanako", PW)).status).toBe(200);
  });

  it("5 回目も間違えたあとに期限が過ぎると、また 5 回試せる", async () => {
    const { register, login, clock } = setup();
    await register();
    for (let i = 0; i < 5; i++) await login("Hanako", "wrong-password");
    clock.ms = T0 + LOGIN_LOCK_SECONDS * 1000;
    for (let i = 0; i < 4; i++) expect((await login("Hanako", "wrong-password")).status).toBe(401);
    expect((await login("Hanako", PW)).status).toBe(200);
  });

  it("同時に来ても、4 回失敗済みなら照合の結果が使われるのは 1 本だけ", async () => {
    const { register, login } = setup();
    await register();
    for (let i = 0; i < 4; i++) await login("Hanako", "wrong-password");
    const rs = await Promise.all(Array.from({ length: 10 }, () => login("Hanako", PW)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it("AC-3: 成功すると failed_count と locked_until が 0 に戻る", async () => {
    const { register, login, db } = setup();
    await register();
    for (let i = 0; i < 3; i++) await login("Hanako", "wrong-password");
    expect((await getLoginRecord(db, "Hanako"))!.failed_count).toBe(3);
    expect((await login("Hanako", PW)).status).toBe(200);
    expect(await getLoginRecord(db, "Hanako")).toMatchObject({ failed_count: 0, locked_until: 0 });
  });

  it("AC-5: 名前なし・パスワード違い・ロック中は、同じ状態コード・本文・ヘッダ", async () => {
    const { register, login } = setup();
    await register();
    const ghost = await login("Nobody", PW);
    const wrong = await login("Hanako", "wrong-password");
    for (let i = 0; i < 4; i++) await login("Hanako", "wrong-password");
    const locked = await login("Hanako", PW);
    const shape = async (r: Response) => ({
      status: r.status,
      body: await r.text(),
      headers: [...r.headers.entries()].sort(),
    });
    expect(ghost.status).toBe(401);
    const g = await shape(ghost);
    expect(g).toEqual(await shape(wrong));
    expect(g).toEqual(await shape(locked));
    expect(JSON.parse(g.body)).toEqual({ error: "invalid_credentials" });
    expect(cookieOf(ghost)).toBe("");
    expect(locked.headers.get("retry-after")).toBeNull();
  });

  it("規則に合わない名前や短いパスワードも、通常の失敗(401)と同じ", async () => {
    const { login } = setup();
    for (const [n, p] of [
      ["", PW],
      ["x".repeat(100), PW],
      ["Hanako", "short"],
    ] as const) {
      const r = await login(n, p);
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ error: "invalid_credentials" });
    }
  });

  it("壊れた保存値の行でも 401(例外にしない)", async () => {
    const { register, login, memory } = setup();
    await register();
    memory.tables.get("hanare-users")!.get("hanako")!["password_hash"] = "garbage";
    expect((await login("Hanako", PW)).status).toBe(401);
  });

  it("入力の形: JSON 以外は 415、壊れた JSON は 400、大きすぎは 413、型違いは 400", async () => {
    const { json, app } = setup();
    expect(
      (
        await app.request("/login", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: "x",
        })
      ).status,
    ).toBe(415);
    expect((await json("/login", "{oops")).status).toBe(400);
    expect((await json("/login", "[]")).status).toBe(400);
    expect((await json("/login", "null")).status).toBe(400);
    expect((await json("/login", { name: 1, password: PW })).status).toBe(400);
    expect((await json("/login", { name: "a", password: 1 })).status).toBe(400);
    expect((await json("/login", { name: "a", password: "p".repeat(200) })).status).toBe(400);
    expect(
      (await json("/login", { name: "a".repeat(LOGIN_MAX_BODY_BYTES), password: PW })).status,
    ).toBe(413);
  });

  it("鍵が取れないと 500。失敗は数えない", async () => {
    let ok = false;
    const { register, login, db, lines } = setup({
      getSigningKey: async () => {
        if (!ok) throw new Error(`ssm down ${KEY_B64}`);
        return KEY;
      },
    });
    await register();
    const res = await login("Hanako", PW);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    expect(cookieOf(res)).toBe("");
    expect((await getLoginRecord(db, "Hanako"))!.failed_count).toBe(0);
    expect(lines.join("\n")).not.toContain(KEY_B64);
    ok = true;
    expect((await login("Hanako", PW)).status).toBe(200);
  });

  it("DB のエラーは 500(詳細は出さない)", async () => {
    const real = createMemoryDb();
    const { register, login } = setup({ db: real });
    await register();
    const broken = setup({ db: { send: async () => Promise.reject(new Error("boom")) } });
    const res = await broken.login("Hanako", PW);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    expect((await login("Hanako", PW)).status).toBe(200);
  });

  it("保存値が本番より弱ければ、成功時に目標の強さで保存し直す(パスワードは変わらない)", async () => {
    const db = createMemoryDb();
    const weak = setup({ db });
    await weak.register();
    const before = (await getLoginRecord(db, "Hanako"))!.password_hash;
    expect(before).toContain("N=16,");
    const strong = setup({ db, scryptParams: { N: 32, r: 8, p: 1 } });
    expect((await strong.login("Hanako", PW)).status).toBe(200);
    const after = (await getLoginRecord(db, "Hanako"))!.password_hash;
    expect(after).toContain("N=32,");
    expect(await verifyPassword(PW, after)).toBe(true);
    // 同じ強さなら書き換えない
    expect((await strong.login("Hanako", PW)).status).toBe(200);
    expect((await getLoginRecord(db, "Hanako"))!.password_hash).toBe(after);
  });

  it("再ハッシュの保存に失敗しても、ログインは通る", async () => {
    const real = createMemoryDb();
    const weak = setup({ db: real });
    await weak.register();
    const flaky = {
      send: (cmd: unknown) =>
        cmd instanceof UpdateCommand && cmd.input.UpdateExpression === "SET password_hash = :new"
          ? Promise.reject(new Error("boom"))
          : real.send(cmd as never),
    };
    const strong = setup({ db: flaky as never, scryptParams: { N: 32, r: 8, p: 1 } });
    const res = await strong.login("Hanako", PW);
    expect(res.status).toBe(200);
    expect(strong.lines.some((l) => l.includes("login_rehash_failed"))).toBe(true);
  });

  it("AC-6: ログにパスワード・トークン・鍵・名前が出ない", async () => {
    const { register, login, lines } = setup();
    await register("SecretName");
    const ok = await login("SecretName", PW);
    await login("SecretName", "wrong-password-xyz");
    await login("GhostName", "ghost-password-xyz");
    for (let i = 0; i < 6; i++) await login("SecretName", "wrong-password-xyz");
    const token = cookieOf(ok).split(";")[0]!.split("=")[1]!;
    const logs = lines.join("\n");
    for (const secret of [
      PW,
      "wrong-password-xyz",
      "ghost-password-xyz",
      token,
      KEY_B64,
      "SecretName",
      "GhostName",
    ]) {
      expect(logs).not.toContain(secret);
    }
    expect(logs).toContain('"event":"login_succeeded"');
    expect(logs).toContain('"user_id":"U1"');
    expect(logs).toContain('"event":"login_failed"');
  });
});

describe("POST /logout", () => {
  it("クッキーを、発行時と同じ属性で Max-Age=0 にして失効させる(204)", async () => {
    const { app, register, login } = setup();
    await register();
    const issued = cookieOf(await login("Hanako", PW));
    const res = await app.request("/logout", { method: "POST" });
    expect(res.status).toBe(204);
    const c = cookieOf(res);
    expect(c).toMatch(/^__Host-session=;/);
    expect(c).toContain("Max-Age=0");
    for (const attr of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
      expect(issued).toContain(attr);
      expect(c).toContain(attr);
    }
    expect(c).not.toMatch(/Domain/i);
  });
});

describe("requireAuth", () => {
  const nowRef = { ms: T0 };
  const NK = "hanako";
  let db: ReturnType<typeof createMemoryDb>;
  beforeEach(async () => {
    db = createMemoryDb();
    await createUser(db, {
      userId: "U1",
      displayName: "Hanako",
      passwordHash: "x",
      recoveryHash: "y",
      createdAt: new Date(T0),
    });
  });
  function guarded(getSigningKey: () => Promise<Uint8Array> = async () => KEY) {
    const app = new Hono<AuthEnv>();
    app.get("/me", requireAuth({ db: () => db, nowMs: () => nowRef.ms, getSigningKey }), (c) =>
      c.json({ user_id: c.get("userId") }),
    );
    return app;
  }
  const get = (app: Hono<AuthEnv>, cookie?: string) =>
    app.request("/me", cookie ? { headers: { cookie } } : {});
  const token = (claims = { userId: "U1", nameKey: NK, ver: 0 }) =>
    issueToken(claims, KEY, Math.floor(T0 / 1000));

  it("正しいトークンなら user_id が読める", async () => {
    nowRef.ms = T0;
    const res = await get(guarded(), `__Host-session=${token()}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user_id: "U1" });
  });

  it("AC-5: ver が合わない(復旧で上がった)・user_id が違う・ユーザーがいないトークンは 401", async () => {
    nowRef.ms = T0;
    const t = token();
    expect((await get(guarded(), `__Host-session=${t}`)).status).toBe(200);
    // session_version を上げる
    await recoverPassword(db, NK, "y", "x2", "y2");
    expect((await get(guarded(), `__Host-session=${t}`)).status).toBe(401);
    // 新しい世代のトークンは通る
    expect(
      (await get(guarded(), `__Host-session=${token({ userId: "U1", nameKey: NK, ver: 1 })}`))
        .status,
    ).toBe(200);
    // 未来の ver も通さない
    expect(
      (await get(guarded(), `__Host-session=${token({ userId: "U1", nameKey: NK, ver: 2 })}`))
        .status,
    ).toBe(401);
    // 別人の user_id(退会後に同じ名前を取られた場合など)
    expect(
      (await get(guarded(), `__Host-session=${token({ userId: "U9", nameKey: NK, ver: 1 })}`))
        .status,
    ).toBe(401);
    // 存在しないユーザー
    expect(
      (await get(guarded(), `__Host-session=${token({ userId: "U1", nameKey: "nobody", ver: 0 })}`))
        .status,
    ).toBe(401);
  });

  it("AC-5: session_version が無い古い行は 0 とみなす", async () => {
    nowRef.ms = T0;
    delete db.tables.get("hanare-users")?.get(NK)?.["session_version"];
    expect((await get(guarded(), `__Host-session=${token()}`)).status).toBe(200);
  });

  it("AC-5: 旧形式(ver・nk なし)のトークンは 401", async () => {
    nowRef.ms = T0;
    const p = Buffer.from(
      JSON.stringify({ sub: "U1", iat: T0 / 1000, exp: T0 / 1000 + 100 }),
    ).toString("base64url");
    const sig = createHmac("sha256", KEY).update(p).digest("base64url");
    expect((await get(guarded(), `__Host-session=${p}.${sig}`)).status).toBe(401);
  });

  it("AC-4: クッキーなし・署名を壊したもの・期限切れ・別名のクッキーは 401", async () => {
    nowRef.ms = T0;
    const t = token();
    const broken = t.slice(0, -2) + (t.endsWith("AA") ? "BB" : "AA");
    for (const cookie of [
      undefined,
      `__Host-session=${broken}`,
      "session=" + t,
      "__Host-session=",
    ]) {
      const res = await get(guarded(), cookie);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    nowRef.ms = T0 + TOKEN_TTL_SECONDS * 1000;
    expect((await get(guarded(), `__Host-session=${t}`)).status).toBe(401);
  });

  it("鍵が取れないときは 500", async () => {
    nowRef.ms = T0;
    const res = await get(
      guarded(async () => {
        throw new Error("down");
      }),
      `__Host-session=${token()}`,
    );
    expect(res.status).toBe(500);
  });
});

describe("DUMMY_PASSWORD_HASH", () => {
  it("AC-8: 本番のパラメータで parse を通る(= verify で scrypt が実際に走る)", () => {
    expect(isVerifiable(DUMMY_PASSWORD_HASH)).toBe(true);
    // 本番のパラメータと同じ重さ(弱ければ needsRehash が true になる)。
    expect(needsRehash(DUMMY_PASSWORD_HASH, SCRYPT_PARAMS)).toBe(false);
    expect(DUMMY_PASSWORD_HASH).toContain(
      `N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}`,
    );
  });

  it("verifyPassword はダミーに対して false を返す", async () => {
    expect(await verifyPassword("anything", DUMMY_PASSWORD_HASH)).toBe(false);
  });
});
