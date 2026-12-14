import { RULE_VERSION } from "@hanare/rules";
import { describe, expect, it } from "vitest";
import { createApp } from "./app";

describe("確認用ルート", () => {
  const app = createApp();

  it("GET /health は ok とルールの版を返す", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ruleVersion: RULE_VERSION });
  });

  it("未定義のパスは 404 の JSON を返す", async () => {
    const res = await app.request("/nothing");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("GET 以外で /health を呼ぶと 404", async () => {
    const res = await app.request("/health", { method: "POST" });
    expect(res.status).toBe(404);
  });
});
