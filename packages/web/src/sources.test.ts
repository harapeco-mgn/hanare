import { describe, expect, it } from "vitest";

// 非テストのソースを走査する(画面が守る約束の機械的な確認)。
const raw = import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true });
const sources = Object.entries(raw as Record<string, string>).filter(
  ([path]) => !path.endsWith(".test.ts"),
);
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("ソースの走査", () => {
  it("走査の対象が空でない(走査が空振りしていない)", () => {
    const names = sources.map(([path]) => path);
    expect(names).toContain("./seed.ts");
    expect(names).toContain("./dom/main.ts");
    expect(names.length).toBeGreaterThanOrEqual(10);
  });

  it("乱数を呼ぶのは seed.ts だけ", () => {
    const users = sources
      .filter(([, text]) => /Math\s*\.\s*random/.test(withoutComments(text)))
      .map(([path]) => path);
    expect(users).toEqual(["./seed.ts"]);
  });

  it("時刻を直接読まない(時計は外から数字で渡す)", () => {
    for (const [path, text] of sources) {
      const code = withoutComments(text);
      expect(code, path).not.toMatch(/Date\s*\.\s*now/);
      expect(code, path).not.toMatch(/performance\s*\.\s*now/);
      expect(code, path).not.toMatch(/new\s+Date\s*\(/);
    }
  });

  it("画面は隣を判定しない(neighborsOf を取り込まない)", () => {
    for (const [path, text] of sources) expect(text, path).not.toContain("neighborsOf");
  });

  it("URL 由来の値を HTML として差し込まず、種と記録をログに出さない", () => {
    for (const [path, text] of sources) {
      const code = withoutComments(text);
      expect(code, path).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write/,
      );
      expect(code, path).not.toMatch(/console\s*\./);
      expect(code, path).not.toMatch(/\beval\s*\(/);
    }
  });
});
