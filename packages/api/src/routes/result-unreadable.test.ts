import { describe, expect, it, vi } from "vitest";

vi.mock("@hanare/rules", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@hanare/rules")>();
  return { ...actual, verifyRecord: () => ({ ok: false, reason: "unreadable" }) };
});

const { RULE_VERSION } = await import("@hanare/rules");
const { createApp } = await import("../app");
const { TABLES } = await import("../db/config");
const { createMemoryDb } = await import("../db/memory");
const { createSession, getSession } = await import("../db/sessions");

describe("POST /sessions/:id/result: 再生中の内部の例外(unreadable)", () => {
  it("422 ではなく 500。ログに理由を残し、scores は空でセッションは playing のまま", async () => {
    const db = createMemoryDb();
    const lines: string[] = [];
    let n = 0;
    const app = createApp({
      db,
      nowMs: () => 1_800_000_000_000,
      newUserId: () => `U${++n}`,
      newRecoveryCode: () => "ABCD-EFGH-JKMN-PQRS-TVWX",
      scryptParams: { N: 16, r: 8, p: 1 },
      nameBlocklist: [],
      getSigningKey: async () => new Uint8Array(32).fill(5),
      log: (l) => lines.push(l),
    });
    const json = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const pw = "hunter2-hunter2";
    await json("/users", { name: "Hanako", password: pw });
    const login = await json("/login", { name: "Hanako", password: pw });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
    await createSession(db, {
      sessionId: "S1",
      seed: 1,
      ruleVersion: RULE_VERSION,
      nowSec: 1_800_000_000,
    });
    const res = await json("/sessions/S1/result", { record: [0, "t"] }, { cookie });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    const text = lines.join("\n");
    expect(text).toContain("result_error");
    expect(text).toContain("unreadable");
    expect(text).not.toContain('[0,"t"]');
    expect(db.tables.get(TABLES.scores)?.size ?? 0).toBe(0);
    expect((await getSession(db, "S1"))?.status).toBe("playing");
  });
});
