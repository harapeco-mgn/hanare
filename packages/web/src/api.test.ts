import { describe, expect, it } from "vitest";
import { EMPTY_SHA256, createApiClient, sha256Hex, type FetchLike } from "./api";

interface Call {
  url: string;
  init: RequestInit;
}

function fake(respond: () => Response | Promise<Response>): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond();
    },
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

describe("sha256Hex", () => {
  it("空の文字列は既知の値、本文は 16 進 64 文字", async () => {
    expect(await sha256Hex("")).toBe(EMPTY_SHA256);
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("共通の呼び出し", () => {
  it("本文があれば、その本文の SHA-256 と JSON の型を付け、同じドメインへ送る", async () => {
    const f = fake(() => json(200, { a: 1 }));
    const r = await createApiClient(f.fetch).request("POST", "/x", { password: "ひみつ" });
    const sent = f.calls[0]!;
    const body = JSON.stringify({ password: "ひみつ" });
    expect(sent.url).toBe("/api/x");
    expect(sent.init.body).toBe(body);
    const h = sent.init.headers as Record<string, string>;
    expect(h["x-amz-content-sha256"]).toBe(await sha256Hex(body));
    expect(h["content-type"]).toBe("application/json");
    expect(sent.init.credentials).toBe("same-origin");
    expect(r).toEqual({ ok: true, status: 200, data: { a: 1 } });
  });

  it("DELETE でも、本文があればその本文のハッシュを付ける", async () => {
    const f = fake(() => new Response(null, { status: 204 }));
    await createApiClient(f.fetch).request("DELETE", "/me", { password: "abcdefgh" });
    const h = f.calls[0]!.init.headers as Record<string, string>;
    expect(h["x-amz-content-sha256"]).toBe(await sha256Hex('{"password":"abcdefgh"}'));
  });

  it("本文がなければ、空の本文のハッシュを付け、content-type は付けない", async () => {
    const f = fake(() => new Response(null, { status: 204 }));
    const r = await createApiClient(f.fetch).request("POST", "/sessions");
    const h = f.calls[0]!.init.headers as Record<string, string>;
    expect(h["x-amz-content-sha256"]).toBe(EMPTY_SHA256);
    expect(h["content-type"]).toBeUndefined();
    expect(f.calls[0]!.init.body).toBeUndefined();
    expect(r).toEqual({ ok: true, status: 204, data: null });
  });

  it("状態コードを種類に分ける。Retry-After は秒で読む", async () => {
    const cases: [number, string][] = [
      [400, "invalid_input"],
      [401, "invalid_credentials"],
      [409, "conflict"],
      [429, "busy"],
      [503, "busy"],
      [500, "server"],
      [403, "server"],
      [413, "server"],
    ];
    for (const [status, kind] of cases) {
      const f = fake(() => json(status, { error: "e" }, { "retry-after": "30" }));
      const r = await createApiClient(f.fetch).request("GET", "/x");
      expect(r).toEqual({ ok: false, kind, code: "e", retryAfterSec: 30 });
    }
  });

  it("Retry-After が数字でなければ null。本文が JSON でなくても失敗として返る", async () => {
    const f = fake(
      () => new Response("<html>", { status: 503, headers: { "retry-after": "soon" } }),
    );
    expect(await createApiClient(f.fetch).request("GET", "/x")).toEqual({
      ok: false,
      kind: "busy",
      code: null,
      retryAfterSec: null,
    });
  });

  it("通信の失敗は network。成功なのに本文が壊れていたら server", async () => {
    const down = createApiClient(() => Promise.reject(new TypeError("offline")));
    expect(await down.request("GET", "/x")).toMatchObject({ ok: false, kind: "network" });
    const broken = fake(() => new Response("{", { status: 200 }));
    expect(await createApiClient(broken.fetch).request("GET", "/x")).toMatchObject({
      ok: false,
      kind: "server",
    });
  });
});

describe("登録・ログイン・ログアウト・復旧", () => {
  it("登録: 201 の応答を画面向けの形にする。送る先と本文も確かめる", async () => {
    const f = fake(() =>
      json(201, { user_id: "u1", display_name: "たろう", recovery_code: "AAAA-BBBB" }),
    );
    const r = await createApiClient(f.fetch).register("たろう", "password1");
    expect(r).toEqual({
      ok: true,
      status: 201,
      data: { userId: "u1", displayName: "たろう", recoveryCode: "AAAA-BBBB" },
    });
    expect(f.calls[0]!.url).toBe("/api/users");
    expect(JSON.parse(f.calls[0]!.init.body as string)).toEqual({
      name: "たろう",
      password: "password1",
    });
  });

  it("登録: 409 は conflict、400 はコードを持つ、形が違う成功は server", async () => {
    const taken = fake(() => json(409, { error: "name_taken" }));
    expect(await createApiClient(taken.fetch).register("a", "password1")).toMatchObject({
      kind: "conflict",
    });
    const bad = fake(() => json(400, { error: "invalid_name" }));
    expect(await createApiClient(bad.fetch).register("a", "password1")).toMatchObject({
      kind: "invalid_input",
      code: "invalid_name",
    });
    const odd = fake(() => json(201, { user_id: "u1" }));
    expect(await createApiClient(odd.fetch).register("a", "password1")).toMatchObject({
      kind: "server",
    });
  });

  it("ログイン: 200 と 401", async () => {
    const ok = fake(() => json(200, { user_id: "u1", display_name: "たろう" }));
    expect(await createApiClient(ok.fetch).login("たろう", "password1")).toEqual({
      ok: true,
      status: 200,
      data: { userId: "u1", displayName: "たろう" },
    });
    expect(ok.calls[0]!.url).toBe("/api/login");
    const no = fake(() => json(401, { error: "invalid_credentials" }));
    expect(await createApiClient(no.fetch).login("たろう", "x")).toMatchObject({
      ok: false,
      kind: "invalid_credentials",
    });
    const odd = fake(() => json(200, {}));
    expect(await createApiClient(odd.fetch).login("a", "b")).toMatchObject({ kind: "server" });
  });

  it("ログアウト: 本文なし(空のハッシュ)で 204 を成功にする", async () => {
    const f = fake(() => new Response(null, { status: 204 }));
    const r = await createApiClient(f.fetch).logout();
    expect(r).toEqual({ ok: true, status: 204, data: null });
    expect(f.calls[0]!.url).toBe("/api/logout");
    expect((f.calls[0]!.init.headers as Record<string, string>)["x-amz-content-sha256"]).toBe(
      EMPTY_SHA256,
    );
    const down = createApiClient(() => Promise.reject(new Error("x")));
    expect(await down.logout()).toMatchObject({ ok: false, kind: "network" });
  });

  it("復旧: 新しい復旧コードを返す。送る本文の名前も確かめる", async () => {
    const f = fake(() => json(200, { recovery_code: "CCCC-DDDD" }));
    const r = await createApiClient(f.fetch).recover("たろう", "AAAA-BBBB", "newpassword1");
    expect(r).toEqual({ ok: true, status: 200, data: { recoveryCode: "CCCC-DDDD" } });
    expect(f.calls[0]!.url).toBe("/api/password/recover");
    expect(JSON.parse(f.calls[0]!.init.body as string)).toEqual({
      name: "たろう",
      recovery_code: "AAAA-BBBB",
      new_password: "newpassword1",
    });
    const odd = fake(() => json(200, {}));
    expect(await createApiClient(odd.fetch).recover("a", "b", "c")).toMatchObject({
      kind: "server",
    });
  });
});
