import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TOKEN_TTL_SECONDS, issueToken, verifyToken, type TokenClaims } from "./token";

const KEY = new Uint8Array(32).fill(7);
const OTHER = new Uint8Array(32).fill(8);
const NOW = 1_800_000_000;
const C1: TokenClaims = { userId: "U1", nameKey: "hanako", ver: 0 };
const base = { sub: "U1", nk: "hanako", ver: 0 };

function sign(payload: unknown, key: Uint8Array = KEY): string {
  const p = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload)).toString(
    "base64url",
  );
  return `${p}.${createHmac("sha256", key).update(p).digest("base64url")}`;
}

describe("token", () => {
  it("発行したトークンは、同じ鍵で user_id に戻る", () => {
    const t = issueToken(C1, KEY, NOW);
    expect(t).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(verifyToken(t, KEY, NOW)).toEqual(C1);
    expect(verifyToken(t, KEY, NOW + TOKEN_TTL_SECONDS - 1)).toEqual(C1);
  });

  it("AC-4: 期限切れは拒否(期限ちょうども拒否)", () => {
    const t = issueToken(C1, KEY, NOW);
    expect(verifyToken(t, KEY, NOW + TOKEN_TTL_SECONDS)).toBeUndefined();
    expect(verifyToken(t, KEY, NOW + TOKEN_TTL_SECONDS + 1)).toBeUndefined();
  });

  it("AC-4: 署名を壊したもの、本文を差し替えたもの、別の鍵のものは拒否", () => {
    const t = issueToken(C1, KEY, NOW);
    const [p, s] = t.split(".") as [string, string];
    const flipped = s.slice(0, -1) + (s.endsWith("A") ? "B" : "A");
    expect(verifyToken(`${p}.${flipped}`, KEY, NOW)).toBeUndefined();
    expect(verifyToken(`${p}.${s.slice(0, -2)}`, KEY, NOW)).toBeUndefined();
    expect(verifyToken(`${p}.`, KEY, NOW)).toBeUndefined();
    const forged = Buffer.from(
      JSON.stringify({ ...base, sub: "U2", iat: NOW, exp: NOW + 10 }),
    ).toString("base64url");
    expect(verifyToken(`${forged}.${s}`, KEY, NOW)).toBeUndefined();
    expect(verifyToken(t, OTHER, NOW)).toBeUndefined();
  });

  it("同じ署名の別表記(base64url の余り bit だけ違う)は拒否", () => {
    const t = issueToken(C1, KEY, NOW);
    const [p, s] = t.split(".") as [string, string];
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const alt = [...alphabet]
      .map((ch) => s.slice(0, -1) + ch)
      .find((v) => v !== s && Buffer.from(v, "base64url").equals(Buffer.from(s, "base64url")));
    expect(alt).toBeDefined();
    expect(verifyToken(`${p}.${alt}`, KEY, NOW)).toBeUndefined();
  });

  it("形式の不正は拒否(例外にしない)", () => {
    for (const bad of ["", "abc", "a.b.c", ".", "..", "a.b", "😀.😀"]) {
      expect(verifyToken(bad, KEY, NOW)).toBeUndefined();
    }
    // 署名が正しくても、中身が決まりに合わないもの
    for (const payload of [
      "not json",
      "null",
      "[]",
      { iat: NOW, exp: NOW + 10 },
      { sub: "U1", iat: NOW, exp: NOW + 10 }, // 旧形式(nk・ver なし)
      { sub: "U1", nk: "hanako", iat: NOW, exp: NOW + 10 }, // ver なし
      { sub: "U1", ver: 0, iat: NOW, exp: NOW + 10 }, // nk なし
      { ...base, nk: "", iat: NOW, exp: NOW + 10 },
      { ...base, nk: 5, iat: NOW, exp: NOW + 10 },
      { ...base, nk: "a".repeat(401), iat: NOW, exp: NOW + 10 },
      { ...base, ver: -1, iat: NOW, exp: NOW + 10 },
      { ...base, ver: 1.5, iat: NOW, exp: NOW + 10 },
      { ...base, ver: "0", iat: NOW, exp: NOW + 10 },
      { ...base, sub: "", iat: NOW, exp: NOW + 10 },
      { ...base, sub: 1, iat: NOW, exp: NOW + 10 },
      { ...base, iat: "x", exp: NOW + 10 },
      { ...base, iat: NOW, exp: "x" },
      { ...base, iat: NOW, exp: NaN },
      { ...base, iat: NOW + 1000, exp: NOW + 2000 }, // 未来に発行されたもの
      { ...base, iat: NOW, exp: NOW + TOKEN_TTL_SECONDS + 1 }, // 寿命が長すぎる
      { ...base, iat: NOW, exp: NOW - 1 },
    ]) {
      expect(verifyToken(sign(payload), KEY, NOW)).toBeUndefined();
    }
    expect(verifyToken(sign({ ...base, iat: NOW, exp: NOW + 10 }), KEY, NOW)).toEqual(C1);
  });

  it("時計のずれは少しだけ許す(iat が 60 秒先まで)", () => {
    const t = issueToken(C1, KEY, NOW + 60);
    expect(verifyToken(t, KEY, NOW)).toEqual(C1);
    expect(verifyToken(issueToken(C1, KEY, NOW + 61), KEY, NOW)).toBeUndefined();
  });

  it("鍵が短すぎるときは発行も検証もしない", () => {
    expect(() => issueToken(C1, new Uint8Array(8), NOW)).toThrow();
    expect(
      verifyToken(
        sign({ ...base, iat: NOW, exp: NOW + 10 }, new Uint8Array(8)),
        new Uint8Array(8),
        NOW,
      ),
    ).toBeUndefined();
  });
});
