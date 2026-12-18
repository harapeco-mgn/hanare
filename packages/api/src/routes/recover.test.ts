import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

// scrypt の呼び出し回数を数える(中身は本物のまま)。
const counter = vi.hoisted(() => ({ scrypts: 0 }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    scrypt: (...args: Parameters<typeof actual.scrypt>) => {
      counter.scrypts++;
      return actual.scrypt(...args);
    },
  };
});
import { createApp } from "../app";
import type { Db } from "../db/client";
import { requireAuth, type AuthEnv } from "../auth/require-auth";
import { verifyPassword } from "../auth/secret-hash";
import { verifyRecoveryCode } from "../auth/recovery-code";
import { LOGIN_LOCK_SECONDS } from "../db/config";
import { createMemoryDb } from "../db/memory";
import { getLoginRecord } from "../db/users";
import { RECOVER_MAX_BODY_BYTES, RECOVERY_CODE_INPUT_MAX } from "./recover";

const T0 = 1_800_000_000_000;
const PW = "hunter2-hunter2";
const NEW_PW = "brand-new-password";
const CODE1 = "ABCD-EFGH-JKMN-PQRS-TVWX";
const CODE2 = "2222-3333-4444-5555-6666";
const KEY = new Uint8Array(32).fill(5);
const FAST = { N: 16, r: 8, p: 1 };

function setup() {
  const db = createMemoryDb();
  const lines: string[] = [];
  const clock = { ms: T0 };
  const codes = [CODE1, CODE2, "7777-8888-9999-AAAA-BBBB", "CCCC-DDDD-EEEE-FFFF-GGGG"];
  let regs = 0;
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => clock.ms,
    newUserId: () => `U${++n}`,
    newRecoveryCode: () => codes[regs++]!,
    scryptParams: FAST,
    nameBlocklist: [],
    getSigningKey: async () => KEY,
    log: (l) => lines.push(l),
  });
  const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const register = (name = "Hanako") => json("/users", { name, password: PW });
  const login = (name: string, password: string) => json("/login", { name, password });
  const recover = (name: string, recovery_code: string, new_password = NEW_PW) =>
    json("/password/recover", { name, recovery_code, new_password });
  const guarded = () => {
    const g = new Hono<AuthEnv>();
    g.get(
      "/me",
      requireAuth({ db: () => db, nowMs: () => clock.ms, getSigningKey: async () => KEY }),
      (c) => c.json({ user_id: c.get("userId") }),
    );
    return (cookie: string) => g.request("/me", { headers: { cookie } });
  };
  return { app, db, lines, clock, json, register, login, recover, guarded };
}

const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0]!;

describe("POST /password/recover", () => {
  beforeEach(() => {
    counter.scrypts = 0;
  });

  it("旧パス /recover は 404", async () => {
    const { json } = setup();
    expect(
      (
        await json("/recover", {
          name: "Hanako",
          recovery_code: CODE1,
          new_password: NEW_PW,
        })
      ).status,
    ).toBe(404);
  });

  it("AC-1: 正しい復旧コードで新しいパスワードになり、古いパスワードは使えない", async () => {
    const { register, recover, login } = setup();
    await register();
    const res = await recover("Hanako", CODE1);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect((await login("Hanako", NEW_PW)).status).toBe(200);
    expect((await login("Hanako", PW)).status).toBe(401);
  });

  it("復旧コードの書き写しの揺れ(小文字・ハイフンなし)でも通る。名前も正規化される", async () => {
    const { register, recover, login } = setup();
    await register();
    expect((await recover("ＨＡＮＡＫＯ", "abcdefghjkmnpqrstvwx")).status).toBe(200);
    expect((await login("Hanako", NEW_PW)).status).toBe(200);
  });

  it("AC-3: 新しい復旧コードが一度だけ返り、古いコードは使えなくなる", async () => {
    const { register, recover, db } = setup();
    await register();
    const res = await recover("Hanako", CODE1);
    expect(await res.json()).toEqual({ recovery_code: CODE2 });
    const rec = (await getLoginRecord(db, "Hanako"))!;
    expect(await verifyRecoveryCode(CODE2, rec.recovery_hash)).toBe(true);
    expect(await verifyRecoveryCode(CODE1, rec.recovery_hash)).toBe(false);
    expect((await recover("Hanako", CODE1, "another-password")).status).toBe(401);
    // 新しいコードでもう一度復旧できる
    expect((await recover("Hanako", CODE2, "another-password")).status).toBe(200);
  });

  it("AC-2: コードが違うと 401 で、失敗に数えられる(5 回で正しくても拒否)", async () => {
    const { register, recover, db, login } = setup();
    await register();
    const res = await recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "invalid_credentials" });
    expect((await getLoginRecord(db, "Hanako"))!.failed_count).toBe(1);
    for (let i = 0; i < 4; i++) await recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    // 6 回目は正しいコードでも拒否。パスワードは変わらない
    expect((await recover("Hanako", CODE1)).status).toBe(401);
    expect((await login("Hanako", PW)).status).toBe(401); // ログインも同じカウンタでロック中
  });

  it("AC-6: ロックはログインの失敗と共有。ロック・名前なし・コード違いは同じ応答。期限が来れば復旧できる", async () => {
    const { register, recover, login, clock } = setup();
    await register();
    for (let i = 0; i < 5; i++) await login("Hanako", "wrong-password");
    const locked = await recover("Hanako", CODE1);
    const noUser = await recover("Nobody", CODE1);
    const wrong = await (async () => {
      const s = setup();
      await s.register();
      return s.recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    })();
    for (const r of [locked, noUser, wrong]) {
      expect(r.status).toBe(401);
      expect(await r.clone().json()).toEqual({ error: "invalid_credentials" });
    }
    clock.ms = T0 + LOGIN_LOCK_SECONDS * 1000;
    expect((await recover("Hanako", CODE1)).status).toBe(200);
  });

  it("AC-6: 成功すると失敗の数えとロックが戻る", async () => {
    const { register, recover, db } = setup();
    await register();
    for (let i = 0; i < 3; i++) await recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    expect((await recover("Hanako", CODE1)).status).toBe(200);
    expect(await getLoginRecord(db, "Hanako")).toMatchObject({ failed_count: 0, locked_until: 0 });
  });

  it("AC-6: 名前がなくてもロック中でも、コード違いと同じく scrypt を 1 回だけ走らせる", async () => {
    const { register, recover, login } = setup();
    await register();
    const count = async (f: () => Response | Promise<Response>) => {
      counter.scrypts = 0;
      expect((await f()).status).toBe(401);
      return counter.scrypts;
    };
    const wrong = await count(() => recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ"));
    const noUser = await count(() => recover("Nobody", CODE1));
    for (let i = 0; i < 5; i++) await login("Hanako", "wrong-password");
    const locked = await count(() => recover("Hanako", CODE1));
    expect([wrong, noUser, locked]).toEqual([1, 1, 1]);
  });

  it("AC-5: 復旧すると、発行済みのトークンは全て失効する。クッキーは発行しない", async () => {
    const { register, recover, login, guarded } = setup();
    await register();
    const old = cookieOf(await login("Hanako", PW));
    const me = guarded();
    expect((await me(old)).status).toBe(200);
    const res = await recover("Hanako", CODE1);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await me(old)).status).toBe(401);
    // 新しいパスワードで再ログインすれば新しいトークンが通る
    const fresh = cookieOf(await login("Hanako", NEW_PW));
    expect((await me(fresh)).status).toBe(200);
  });

  it("AC-7: 同じ復旧コードの同時使用は 1 本しか成功しない(条件付き更新)", async () => {
    const { register, recover, db } = setup();
    await register();
    const results = await Promise.all([
      recover("Hanako", CODE1, "first-new-password"),
      recover("Hanako", CODE1, "second-new-password"),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const rec = (await getLoginRecord(db, "Hanako"))!;
    expect(rec.session_version).toBe(1);
    const winner = results[0]!.status === 200 ? "first-new-password" : "second-new-password";
    expect(await verifyPassword(winner, rec.password_hash)).toBe(true);
  });

  it("AC-7: 入力の検査(415・400・413)。形の不正は失敗に数えない", async () => {
    const { register, json, recover, db } = setup();
    await register();
    expect((await json("/password/recover", "x", { "content-type": "text/plain" })).status).toBe(
      415,
    );
    expect((await json("/password/recover", "{oops")).status).toBe(400);
    expect((await json("/password/recover", "[]")).status).toBe(400);
    expect((await json("/password/recover", "null")).status).toBe(400);
    const bad: unknown[] = [
      { recovery_code: CODE1, new_password: NEW_PW },
      { name: 1, recovery_code: CODE1, new_password: NEW_PW },
      { name: "Hanako", new_password: NEW_PW },
      { name: "Hanako", recovery_code: 5, new_password: NEW_PW },
      {
        name: "Hanako",
        recovery_code: "A".repeat(RECOVERY_CODE_INPUT_MAX + 1),
        new_password: NEW_PW,
      },
      { name: "a".repeat(201), recovery_code: CODE1, new_password: NEW_PW },
      { name: "Hanako", recovery_code: CODE1 },
      { name: "Hanako", recovery_code: CODE1, new_password: "short" },
      { name: "Hanako", recovery_code: CODE1, new_password: "a".repeat(129) },
    ];
    for (const b of bad) expect((await json("/password/recover", b)).status).toBe(400);
    const big = await json("/password/recover", {
      name: "Hanako",
      recovery_code: CODE1,
      new_password: NEW_PW,
      pad: "x".repeat(RECOVER_MAX_BODY_BYTES),
    });
    expect(big.status).toBe(413);
    expect((await getLoginRecord(db, "Hanako"))!.failed_count).toBe(0);
    // 上限ちょうどの長さのコードは 400 にならない(401)
    expect((await recover("Hanako", "A".repeat(RECOVERY_CODE_INPUT_MAX))).status).toBe(401);
  });

  it("DB エラーは 500(本文に詳細を出さない)", async () => {
    const db = {
      send: async () => {
        throw new Error("boom detail");
      },
    } as unknown as Db;
    const app = createApp({
      db,
      scryptParams: FAST,
      nameBlocklist: [],
      getSigningKey: async () => KEY,
      log: () => {},
    });
    const res = await app.request("/password/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Hanako", recovery_code: CODE1, new_password: NEW_PW }),
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
  });

  it("AC-4: パスワード・復旧コード・名前がログに出ない", async () => {
    const { register, recover, lines } = setup();
    await register();
    await recover("Hanako", "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
    await recover("Hanako", CODE1, NEW_PW);
    await recover("Nobody", CODE1);
    const all = lines.join("\n");
    expect(all).toContain("recover_failed");
    expect(all).toContain("recover_succeeded");
    for (const secret of [
      PW,
      NEW_PW,
      CODE1,
      CODE2,
      "ZZZZ-ZZZZ",
      "Hanako",
      "Nobody",
      "hanako",
      "scrypt$",
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});
