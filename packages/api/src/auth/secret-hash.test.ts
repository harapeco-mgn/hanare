import { beforeEach, describe, expect, it, vi } from "vitest";

// 比較関数の呼び出しを記録する(中身は本物のまま)。
const tse = vi.hoisted(() => ({ calls: [] as Array<[Buffer, Buffer]> }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    timingSafeEqual: (a: Buffer, b: Buffer) => {
      tse.calls.push([a, b]);
      return actual.timingSafeEqual(a, b);
    },
  };
});

import {
  hashSecret,
  verifyPassword,
  verifySecret,
  SCRYPT_PARAMS,
  hashPassword,
} from "./secret-hash";

const FAST = { N: 16, r: 8, p: 1 };

describe("secret-hash", () => {
  beforeEach(() => (tse.calls.length = 0));

  it("保存形にパラメータとソルトを含み、平文を含まない", async () => {
    const h = await hashSecret("correct horse", FAST, Buffer.alloc(16, 1));
    expect(h).toMatch(/^scrypt\$N=16,r=8,p=1\$[\w-]+\$[\w-]+$/);
    expect(h).not.toContain("correct horse");
  });

  it("同じ入力でもソルトが違えば別のハッシュ", async () => {
    expect(await hashSecret("pw-12345", FAST)).not.toBe(await hashSecret("pw-12345", FAST));
  });

  it("正しい値は通り、違う値は通らない", async () => {
    const h = await hashSecret("pw-12345", FAST);
    expect(await verifySecret("pw-12345", h)).toBe(true);
    expect(await verifySecret("pw-12346", h)).toBe(false);
  });

  it("比較に timingSafeEqual を使う", async () => {
    const h = await hashSecret("pw-12345", FAST);
    await verifySecret("pw-12345", h);
    await verifySecret("wrong-pw", h);
    expect(tse.calls).toHaveLength(2);
    const [a, b] = tse.calls[0] as [Buffer, Buffer];
    expect(a.length).toBe(64);
    expect(b.length).toBe(64);
  });

  it("保存形のパラメータで検証する(将来パラメータを変えても古い行は通る)", async () => {
    const old = await hashSecret("pw-12345", { N: 32, r: 8, p: 1 });
    expect(await verifySecret("pw-12345", old)).toBe(true);
  });

  it("壊れた保存値は例外にせず false", async () => {
    for (const bad of [
      "",
      "plain",
      "bcrypt$N=16,r=8,p=1$aa$bb",
      "scrypt$N=x$aa$bb",
      "scrypt$N=15,r=8,p=1$aa$bb",
      "scrypt$N=16,r=0,p=1$aa$bb",
      "scrypt$N=16,r=8,p=1$$bb",
    ]) {
      expect(await verifySecret("pw-12345", bad)).toBe(false);
    }
    // 長さが違うハッシュ(timingSafeEqual が例外にする前に弾く)
    const h = await hashSecret("pw-12345", FAST);
    const cut = h.slice(0, -4);
    expect(await verifySecret("pw-12345", cut)).toBe(false);
  });

  it("本番のパラメータで往復できる(別名 hashPassword / verifyPassword)", async () => {
    expect(SCRYPT_PARAMS.N).toBe(32768);
    const h = await hashPassword("pw-12345");
    expect(h).toContain("N=32768,r=8,p=1");
    expect(await verifyPassword("pw-12345", h)).toBe(true);
  });
});
