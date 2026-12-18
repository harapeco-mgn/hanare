import { RULE_VERSION } from "@hanare/rules";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createMemoryDb } from "../db/memory";
import { getSession } from "../db/sessions";
import { TABLES, SESSION_TTL_SECONDS } from "../db/config";

const NOW_MS = 1_800_000_000_123;

function setup(over: Partial<Parameters<typeof createApp>[0]> = {}) {
  const db = createMemoryDb();
  const lines: string[] = [];
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => NOW_MS,
    newSeed: () => 2894012345,
    newSessionId: () => `ID${++n}`,
    log: (l) => lines.push(l),
    ...over,
  });
  return { app, db, lines };
}

describe("POST /sessions", () => {
  it("session_id と seed を返し、sessions に playing で保存する", async () => {
    const { app, db } = setup();
    const res = await app.request("/sessions", { method: "POST" });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ session_id: "ID1", seed: 2894012345 });
    expect(await getSession(db, "ID1")).toEqual({
      session_id: "ID1",
      seed: 2894012345,
      mode: "score_attack",
      rule_version: RULE_VERSION,
      status: "playing",
      expires_at: Math.floor(NOW_MS / 1000) + SESSION_TTL_SECONDS,
    });
  });

  it("本文で mode や seed を送っても無視する", async () => {
    const { app, db } = setup();
    const res = await app.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "other", seed: 1, session_id: "X", rule_version: 99 }),
    });
    expect(await res.json()).toEqual({ session_id: "ID1", seed: 2894012345 });
    expect((await getSession(db, "ID1"))?.mode).toBe("score_attack");
    expect(await getSession(db, "X")).toBeUndefined();
  });

  it("壊れた本文でも作れる", async () => {
    const { app } = setup();
    const res = await app.request("/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    expect(res.status).toBe(201);
  });

  it("ログインなしで呼べる", async () => {
    const { app } = setup();
    expect((await app.request("/sessions", { method: "POST" })).status).toBe(201);
  });

  it("呼ぶたびに別のセッションができる", async () => {
    const { app, db } = setup();
    await app.request("/sessions", { method: "POST" });
    await app.request("/sessions", { method: "POST" });
    expect(db.tables.get(TABLES.sessions)?.size).toBe(2);
  });

  it("GET は 404", async () => {
    const { app } = setup();
    expect((await app.request("/sessions")).status).toBe(404);
  });

  it("ログに種を出さない", async () => {
    const { app, lines } = setup();
    await app.request("/sessions", { method: "POST" });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("\n")).not.toContain("2894012345");
    expect(lines.join("\n")).toContain("ID1");
  });

  it("ID が衝突したら引き直す", async () => {
    const ids = ["A", "A", "B"];
    const { app, db } = setup({ newSessionId: () => ids.shift() as string });
    await app.request("/sessions", { method: "POST" }); // A
    const res = await app.request("/sessions", { method: "POST" }); // A 衝突 → B
    expect(res.status).toBe(201);
    expect((await res.json()) as { session_id: string }).toMatchObject({ session_id: "B" });
    expect(db.tables.get(TABLES.sessions)?.size).toBe(2);
  });

  it("衝突が続けば 500", async () => {
    const { app, lines } = setup({ newSessionId: () => "SAME" });
    await app.request("/sessions", { method: "POST" });
    const res = await app.request("/sessions", { method: "POST" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    expect(lines.join("\n")).toContain("session_id_collision");
  });

  it("DB の失敗は 500 で、中身を漏らさない", async () => {
    const db = {
      send: async () => {
        throw new Error("secret detail 2894012345");
      },
    };
    const { app, lines } = setup({ db });
    const res = await app.request("/sessions", { method: "POST" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    const out = lines.join("\n");
    expect(out).toContain("session_create_failed");
    expect(out).not.toContain("secret detail");
  });

  it("時刻・種・ID・ログを省くと実物が使われる", async () => {
    const db = createMemoryDb();
    const app = createApp({ db });
    const res = await app.request("/sessions", { method: "POST" });
    const body = (await res.json()) as { session_id: string; seed: number };
    expect(res.status).toBe(201);
    expect(body.session_id).toMatch(/^[0-9A-Z]{26}$/);
    expect(await getSession(db, body.session_id)).toMatchObject({ seed: body.seed });
  });
});
