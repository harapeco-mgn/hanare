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

  it("エラーは名前(と code)だけ。深すぎる入れ子は伏せる", () => {
    const e = new Error("boom");
    const deep = { a: { b: { c: { d: { e: { f: { g: "x" } } } } } } };
    const parsed = JSON.parse(capture({ err: e, deep }));
    expect(parsed.err).toEqual({ name: "Error" });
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

  it("pw / pin / credential / auth / key / session 系のキーも伏せる(ネストでも)", () => {
    const line = capture({
      pw: "v-secret-1",
      pin: "v-secret-2",
      credentials: "v-secret-3",
      auth: "v-secret-4",
      apiKey: "v-secret-5",
      session: "v-secret-6",
      session_token: "v-secret-7",
      deep: { a: [{ user_pin: "v-secret-8", Session: "v-secret-9" }] },
    });
    expect(line).not.toMatch(/v-secret/);
  });

  it("運用に要る ID と順位のキー、似た名前の無関係なキーは残す", () => {
    const parsed = JSON.parse(
      capture({ session_id: "s1", sessionId: "s2", rank_key: "r1", shipping: "ok", pinned: "ok" }),
    );
    expect(parsed).toMatchObject({
      session_id: "s1",
      sessionId: "s2",
      rank_key: "r1",
      shipping: "ok",
      pinned: "ok",
    });
  });

  it("不正な JSON の SyntaxError(本文にパスワード)を渡しても出力に含まれない", () => {
    let err: unknown;
    try {
      JSON.parse('{"name":"hanako","password":"hunter2-body"');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SyntaxError);
    const line = capture({ err });
    expect(line).not.toMatch(/hunter2/);
    expect(JSON.parse(line).err).toEqual({ name: "SyntaxError" });
  });

  it("code があれば出す", () => {
    const e = Object.assign(new Error("x"), { code: "ECONNRESET" });
    expect(JSON.parse(capture({ err: e })).err).toEqual({ name: "Error", code: "ECONNRESET" });
  });

  it("apikey / privateKey / accessKey / bearer / jwt / otp 系のキーも伏せる", () => {
    const line = capture({
      apikey: "v-secret-1",
      private_key: "v-secret-2",
      accesskey: "v-secret-3",
      bearerValue: "v-secret-4",
      jwt: "v-secret-5",
      otpCode: "v-secret-6",
    });
    expect(line).not.toMatch(/v-secret/);
  });

  it("BigInt を渡しても例外にならず、文字列で出る", () => {
    expect(JSON.parse(capture({ big: 12345678901234567890n, list: [1n] }))).toMatchObject({
      big: "12345678901234567890",
      list: ["1"],
    });
  });
});
