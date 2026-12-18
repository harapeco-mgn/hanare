import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { MAX_BODY_BYTES } from "./users";
import { verifyPassword } from "../auth/secret-hash";
import { verifyRecoveryCode } from "../auth/recovery-code";
import { TABLES } from "../db/config";
import { createMemoryDb } from "../db/memory";
import { getLoginRecord } from "../db/users";

const NOW_MS = 1_800_000_000_123;
const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX";
const PW = "hunter2-hunter2";
const FAST = { N: 16, r: 8, p: 1 };

function setup(over: Partial<Parameters<typeof createApp>[0]> = {}) {
  const db = createMemoryDb();
  const lines: string[] = [];
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => NOW_MS,
    newUserId: () => `U${++n}`,
    newRecoveryCode: () => CODE,
    scryptParams: FAST,
    nameBlocklist: [],
    log: (l) => lines.push(l),
    ...over,
  });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.request("/users", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { app, db, lines, post };
}

describe("POST /users", () => {
  it("201 で user_id・display_name・復旧コードを返す(no-store)", async () => {
    const { post } = setup();
    const res = await post({ name: "たろう", password: PW });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      user_id: "U1",
      display_name: "たろう",
      recovery_code: CODE,
    });
  });

  it("AC-1: パスワードも復旧コードも保存されていない(ハッシュで検証できる)", async () => {
    const { post, db } = setup();
    await post({ name: "Taro", password: PW });
    const rows = [...(db.tables.get(TABLES.users)?.values() ?? [])];
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(PW);
    expect(dump).not.toContain(CODE);
    expect(dump).not.toContain(CODE.replaceAll("-", ""));
    const rec = await getLoginRecord(db, "Taro");
    expect(rec?.name_key).toBe("taro");
    expect(await verifyPassword(PW, rec?.password_hash as string)).toBe(true);
    expect(await verifyRecoveryCode(CODE, rec?.recovery_hash as string)).toBe(true);
    expect(rec?.password_hash).toContain("N=16,r=8,p=1");
  });

  it("AC-2: 同じ名前は 409(大文字小文字・全角半角違いも同じ)", async () => {
    const { post, db } = setup();
    expect((await post({ name: "Taro", password: PW })).status).toBe(201);
    for (const name of ["Taro", "TARO", "ｔａｒｏ"]) {
      const res = await post({ name, password: PW });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "name_taken" });
    }
    expect(db.tables.get(TABLES.users)?.size).toBe(1);
  });

  it("AC-3: 名前 0・13 文字、パスワード 7 文字は 400", async () => {
    const { post, db } = setup();
    const cases: Array<[unknown, string]> = [
      [{ name: "", password: PW }, "invalid_name"],
      [{ name: "あ".repeat(13), password: PW }, "invalid_name"],
      [{ name: "taro", password: "1234567" }, "invalid_password"],
      [{ name: "taro" }, "invalid_password"],
      [{ password: PW }, "invalid_name"],
      [{ name: 1, password: PW }, "invalid_name"],
    ];
    for (const [body, error] of cases) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error });
    }
    expect(db.tables.get(TABLES.users)?.size ?? 0).toBe(0);
  });

  it("見た目が同じ別名は 400", async () => {
    const { post } = setup();
    expect((await post({ name: "aㅤ", password: PW })).status).toBe(400);
  });

  it("不適切な言葉は 400 で、言葉を返さない", async () => {
    const { post } = setup({ nameBlocklist: ["dummy"] });
    const res = await post({ name: "xDUMMYx", password: PW });
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toBe('{"error":"name_not_allowed"}');
  });

  it("入力値をエコーしない", async () => {
    const { post } = setup();
    const res = await post({ name: "", password: "short-secret" });
    expect(await res.text()).not.toContain("short-secret");
  });

  it("壊れた JSON・配列・null は 400", async () => {
    const { post } = setup();
    expect(await (await post("{not json")).json()).toEqual({ error: "invalid_json" });
    expect(await (await post("[]")).json()).toEqual({ error: "invalid_body" });
    expect(await (await post("null")).json()).toEqual({ error: "invalid_body" });
  });

  it("JSON 以外は 415", async () => {
    const { post } = setup();
    expect((await post("name=a", { "content-type": "text/plain" })).status).toBe(415);
    const res = await setup().app.request("/users", { method: "POST" });
    expect(res.status).toBe(415);
  });

  it("巨大な本文は 413", async () => {
    const { post } = setup();
    const res = await post({ name: "a", password: "x".repeat(MAX_BODY_BYTES + 10) });
    expect(res.status).toBe(413);
  });

  it("Content-Length が無い(チャンク)でも上限を超える本文は 413", async () => {
    const { app } = setup();
    const chunk = new TextEncoder().encode("x".repeat(1024));
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (sent >= 4) return ctrl.close();
        sent++;
        ctrl.enqueue(chunk);
      },
    });
    const res = await app.request("/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    });
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.status).toBe(413);
  });

  it("既存の名前は scrypt を走らせる前に 409(壊れたパラメータで走れば 500 になる)", async () => {
    const shared = createMemoryDb();
    await setup({ db: shared }).post({ name: "taro", password: PW });
    const dup = setup({ db: shared, scryptParams: { N: 3, r: 8, p: 1 } });
    const res = await dup.post({ name: "TARO", password: PW });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "name_taken" });
    expect(dup.lines.join("\n")).not.toContain("failed");
  });

  it("先行確認をすり抜けた競合も条件付き書き込みで 409", async () => {
    const shared = createMemoryDb();
    await setup({ db: shared }).post({ name: "taro", password: PW });
    // 先行確認(GetCommand)だけ「いない」を返す
    const racy = {
      send: (cmd: { constructor: { name: string } }) =>
        cmd.constructor.name === "GetCommand" ? Promise.resolve({}) : shared.send(cmd as never),
    };
    const res = await setup({ db: racy as never }).post({ name: "taro", password: PW });
    expect(res.status).toBe(409);
  });

  it("余分な項目(メールアドレスなど)は読まず、保存もしない", async () => {
    const { post, db } = setup();
    await post({ name: "taro", password: PW, email: "a@example.com" });
    expect(JSON.stringify([...(db.tables.get(TABLES.users)?.values() ?? [])])).not.toContain(
      "example.com",
    );
  });

  it("AC-4: 復旧コードは登録応答だけに出る(取得の経路が無い)", async () => {
    const { app, post } = setup();
    const body = await (await post({ name: "taro", password: PW })).text();
    expect(body).toContain(CODE);
    for (const [method, path] of [
      ["GET", "/users"],
      ["GET", "/users/U1"],
      ["GET", "/users/U1/recovery_code"],
      ["GET", "/users/taro"],
      ["PUT", "/users"],
    ]) {
      const res = await app.request(path as string, { method: method as string });
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(CODE);
    }
    // 重複の 409 にも出ない
    expect(await (await post({ name: "taro", password: PW })).text()).not.toContain(CODE);
  });

  it("AC-5: ログにパスワードも復旧コードも出ない(成功・失敗とも)", async () => {
    const ok = setup();
    await ok.post({ name: "taro", password: PW });
    await ok.post({ name: "taro", password: PW });
    await ok.post({ name: "x", password: "{bad" + PW });
    await ok.post("{" + PW);
    const failing = setup({
      db: {
        send: async () => {
          throw new Error(`boom ${PW} ${CODE}`);
        },
      },
    });
    const res = await failing.post({ name: "hanako", password: PW });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    const out = [...ok.lines, ...failing.lines].join("\n");
    expect(ok.lines.join("\n")).toContain("user_registered");
    expect(failing.lines.join("\n")).toContain("user_register_failed");
    for (const secret of [PW, CODE, CODE.replaceAll("-", "")]) expect(out).not.toContain(secret);
  });

  it("実物の時刻・ID・乱数で動く(依存を省略)", async () => {
    const db = createMemoryDb();
    const app = createApp({ db, scryptParams: FAST });
    const call = () =>
      app.request("/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "hanako", password: PW }),
      });
    const body = (await (await call()).json()) as { user_id: string; recovery_code: string };
    expect(body.user_id).toMatch(/^[0-9A-Z]{26}$/);
    expect(body.recovery_code).toMatch(/^([0-9A-Z]{4}-){4}[0-9A-Z]{4}$/);
    expect((await call()).status).toBe(409);
  });

  it("NAME_BLOCKLIST を環境変数から読む", async () => {
    process.env["NAME_BLOCKLIST"] = "zzz";
    try {
      const app = createApp({ db: createMemoryDb(), scryptParams: FAST });
      const res = await app.request("/users", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "azzza", password: PW }),
      });
      expect(res.status).toBe(400);
    } finally {
      delete process.env["NAME_BLOCKLIST"];
    }
  });
});
