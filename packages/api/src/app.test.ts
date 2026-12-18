import { RULE_VERSION } from "@hanare/rules";
import { describe, expect, it } from "vitest";
import { createApp } from "./app";
import { createMemoryDb } from "./db/memory";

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

describe("NAME_BLOCKLIST の警告", () => {
  const warnings = (lines: string[]) => lines.filter((l) => l.includes("name_blocklist_empty"));

  it("環境変数が未設定・空なら起動時に 1 回だけ警告する", () => {
    for (const value of [undefined, "", " , "]) {
      const saved = process.env["NAME_BLOCKLIST"];
      if (value === undefined) delete process.env["NAME_BLOCKLIST"];
      else process.env["NAME_BLOCKLIST"] = value;
      try {
        const lines: string[] = [];
        createApp({ db: createMemoryDb(), log: (l) => lines.push(l) });
        expect(warnings(lines)).toHaveLength(1);
        expect(JSON.parse(warnings(lines)[0] as string).level).toBe("warn");
      } finally {
        if (saved === undefined) delete process.env["NAME_BLOCKLIST"];
        else process.env["NAME_BLOCKLIST"] = saved;
      }
    }
  });

  it("設定済み、または deps で明示したときは警告しない(語も出さない)", () => {
    process.env["NAME_BLOCKLIST"] = "zzz";
    try {
      const lines: string[] = [];
      createApp({ db: createMemoryDb(), log: (l) => lines.push(l) });
      expect(lines.join("\n")).not.toContain("zzz");
      expect(warnings(lines)).toHaveLength(0);
    } finally {
      delete process.env["NAME_BLOCKLIST"];
    }
    const lines: string[] = [];
    createApp({ db: createMemoryDb(), nameBlocklist: [], log: (l) => lines.push(l) });
    expect(warnings(lines)).toHaveLength(0);
  });
});
