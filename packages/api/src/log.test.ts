import { describe, expect, it } from "vitest";
import { REDACTED, logEvent } from "./log";

function capture(fields: Record<string, unknown>): string {
  const lines: string[] = [];
  logEvent((l) => lines.push(l), "info", "login", fields);
  return lines[0]!;
}

describe("logEvent", () => {
  it("パスワード・復旧コード・ハッシュ・トークンの値は出さない", () => {
    const line = capture({
      name: "hanako",
      password: "pw-secret-1",
      newPassword: "pw-secret-2",
      recoveryCode: "rc-secret-3",
      recovery_hash: "rh-secret-4",
      password_hash: "ph-secret-5",
      cookie: "c-secret-6",
      nested: { token: "t-secret-7", list: [{ Authorization: "a-secret-8" }] },
    });
    expect(line).not.toMatch(/secret/);
    expect(line).toContain(REDACTED);
    expect(JSON.parse(line)).toMatchObject({ name: "hanako", level: "info", event: "login" });
  });

  it("エラーは名前とメッセージだけ。深すぎる入れ子は伏せる", () => {
    const e = new Error("boom");
    const deep = { a: { b: { c: { d: { e: { f: { g: "x" } } } } } } };
    const parsed = JSON.parse(capture({ err: e, deep }));
    expect(parsed.err).toEqual({ name: "Error", message: "boom" });
    expect(JSON.stringify(parsed.deep)).toContain(REDACTED);
  });

  it("利用者の値で level / event を上書きできない", () => {
    expect(JSON.parse(capture({ level: "x", event: "y" }))).toMatchObject({
      level: "info",
      event: "login",
    });
  });

  it("ユーザーの保存形(users の行)を渡してもハッシュは出ない", () => {
    const line = capture({
      user: { name_key: "h", password_hash: "zzz-hash", recovery_hash: "yyy-hash" },
    });
    expect(line).not.toMatch(/zzz|yyy/);
  });
});
