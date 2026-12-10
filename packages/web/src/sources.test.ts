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

  it("保存先(localStorage)に触れるのは dom/ だけで、値をログに出さない", () => {
    const users = sources
      .filter(([, text]) => /localStorage/.test(withoutComments(text)))
      .map(([path]) => path);
    expect(users).toEqual(["./dom/storage.ts"]);
    expect(sources.map(([p]) => p)).toContain("./best.ts");
  });

  it("dom/ 以外は window・document に触れない", () => {
    for (const [path, text] of sources) {
      if (path.startsWith("./dom/")) continue;
      expect(withoutComments(text), path).not.toMatch(/\b(window|document)\b/);
    }
  });

  it("配置は区画の数と温室の番号を rules から取り、自分で定義しない", () => {
    const layout = sources.find(([p]) => p === "./layout.ts")?.[1] ?? "";
    expect(layout).toMatch(/from "@hanare\/rules"/);
    expect(layout).not.toMatch(/(const|let)\s+(SLOT_COUNT|GREENHOUSE)\b/);
  });
});

const html = (
  import.meta.glob("../index.html", { query: "?raw", import: "default", eager: true }) as Record<
    string,
    string
  >
)["../index.html"];

describe("index.html の走査", () => {
  it("存在し、避ける言葉を含まない", () => {
    expect(html).toBeTruthy();
    for (const word of ["隣", "水", "しずく"]) expect(html).not.toContain(word);
  });

  it("「はじめる」「もう一度」は実際の button で、結果とタイトルは固定の覆い", () => {
    expect(html).toMatch(/<button id="start" type="button"/);
    expect(html).toMatch(/<button id="again" type="button"/);
    expect(html).toMatch(/\.overlay \{[^}]*position: fixed/);
    expect(html).toMatch(/id="result"[^>]*role="status"/);
    expect(html).toMatch(/<ruby>[\s\S]*<rt id="title-ruby">/);
  });

  it("「Xに投稿」は button で、もう一度の次(Tab 順)。専用の色を足さない", () => {
    expect(html).toMatch(/id="again"[\s\S]*<button id="share" type="button"[^>]*hidden/);
    expect(html).not.toMatch(/#share\s*\{/);
    expect(html).toMatch(/#actions \{[^}]*flex-wrap: wrap/);
    expect(html).toMatch(/#actions button \{[^}]*min-width: 44px/);
    expect(html).toMatch(/button \{[^}]*color: #2b2a35/);
  });

  it("ボタンの文字色は背景色と別の、明示した色(白い覆いの中で白地に白にならない)", () => {
    const rule = (html ?? "").match(/(?:^|\s)button \{([^}]*)\}/)?.[1] ?? "";
    const color = rule.match(/(?:^|[;\s])color:\s*([^;\s]+)/)?.[1];
    const background = rule.match(/background:\s*([^;\s]+)/)?.[1];
    expect(color).toBeTruthy();
    expect(background).toBeTruthy();
    expect(color).not.toBe("inherit");
    expect(color?.toLowerCase()).not.toBe(background?.toLowerCase());
  });
});
