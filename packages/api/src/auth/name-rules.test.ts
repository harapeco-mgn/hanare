import { describe, expect, it } from "vitest";
import { isBlocked, parseBlocklist, validateDisplayName, validatePassword } from "./name-rules";

const ok = (s: string, list: string[] = []) => validateDisplayName(s, list);

describe("validateDisplayName", () => {
  it("1〜12 文字(コードポイント)を通し、前後の空白を落とす", () => {
    expect(ok("あ")).toEqual({ ok: true, name: "あ" });
    expect(ok("あ".repeat(12)).ok).toBe(true);
    expect(ok(" たろう ")).toEqual({ ok: true, name: "たろう" });
    expect(ok("a b")).toEqual({ ok: true, name: "a b" });
    expect(ok("😀".repeat(12)).ok).toBe(true);
  });

  it("0 文字・空白だけ・13 文字は拒否", () => {
    expect(ok("")).toEqual({ ok: false, problem: "invalid_name" });
    expect(ok("   ").ok).toBe(false);
    expect(ok("あ".repeat(13)).ok).toBe(false);
    expect(ok("😀".repeat(13)).ok).toBe(false);
  });

  it("文字列以外は拒否", () => {
    expect(ok(undefined as unknown as string).ok).toBe(false);
    expect(ok(5 as unknown as string).ok).toBe(false);
  });

  it("NFKC で縮む文字でも、表示名の長さで数える", () => {
    // 全角 13 文字は表示名として 13 文字(NFKC 後は 13 でも、元の長さで判定)
    expect(ok("ａ".repeat(13)).ok).toBe(false);
    expect(ok("ａ".repeat(12)).ok).toBe(true);
  });

  it("NFKC で大きく伸びる文字は DB キーの上限で拒否(500 にしない)", () => {
    expect(ok("ﷺ".repeat(12)).ok).toBe(false);
  });

  it.each([
    ["異体字セレクタ", "a️"],
    ["ハングルフィラー", "aㅤ"],
    ["ハングル中声フィラー", "aᅠ"],
    ["半角ハングルフィラー", "aﾠ"],
    ["点字空白", "a⠀"],
    ["私用領域", "a"],
    ["孤立サロゲート", "a\uD800"],
    ["ゼロ幅", "a​b"],
    ["制御文字", "a\u0007b"],
    ["連続空白", "a  b"],
    ["全角空白", "a　b"],
    ["連続する全角空白", "a　　b"],
    ["改行", "a\nb"],
    ["未割り当て", "a͸"],
  ])("見た目が同じ別名: %s は拒否", (_label, name) => {
    expect(ok(name)).toEqual({ ok: false, problem: "invalid_name" });
  });

  it("不適切な言葉(NFKC + 小文字の部分一致)は拒否", () => {
    const list = parseBlocklist("Dummy, ＮＧ語 ,,");
    expect(list).toEqual(["dummy", "ng語"]);
    expect(ok("xxDUMMYxx", list)).toEqual({ ok: false, problem: "name_not_allowed" });
    expect(ok("ng語です", list).ok).toBe(false);
    expect(ok("d u m m y", list).ok).toBe(false);
    expect(ok("ふつう", list).ok).toBe(true);
  });

  it("一覧が空なら弾かない", () => {
    expect(parseBlocklist(undefined)).toEqual([]);
    expect(parseBlocklist("")).toEqual([]);
    expect(isBlocked("anything", [])).toBe(false);
  });
});

describe("validatePassword", () => {
  it("8 文字以上 128 文字以下", () => {
    expect(validatePassword("1234567")).toBe(false);
    expect(validatePassword("12345678")).toBe(true);
    expect(validatePassword("あ".repeat(8))).toBe(true);
    expect(validatePassword("a".repeat(128))).toBe(true);
    expect(validatePassword("a".repeat(129))).toBe(false);
    expect(validatePassword(12345678)).toBe(false);
    expect(validatePassword(undefined)).toBe(false);
  });
});
