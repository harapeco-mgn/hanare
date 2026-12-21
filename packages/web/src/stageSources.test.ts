import { describe, expect, it } from "vitest";

// 画面の配線が守る約束の機械的な確認(ステージ)。
const raw = import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true });
const html = import.meta.glob("../index.html", { query: "?raw", import: "default", eager: true });
const sources = Object.entries(raw as Record<string, string>).filter(
  ([path]) => !path.endsWith(".test.ts"),
);
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const main = withoutComments(sources.find(([p]) => p === "./dom/main.ts")?.[1] ?? "");

describe("ステージの配線(main.ts)", () => {
  it("終了の通知は、ステージ付きの状態を先に分けて、ベスト・ランキングに触れずに戻る", () => {
    const guard = main.indexOf("state.stage !== undefined");
    expect(guard).toBeGreaterThanOrEqual(0);
    expect(main.indexOf("best.submit(")).toBeGreaterThan(guard);
    expect(main.indexOf("ranked.finish(")).toBeGreaterThan(guard);
    const stageBranch = main.slice(guard, main.indexOf("best.submit("));
    expect(stageBranch).toMatch(/return;/);
    expect(stageBranch).not.toMatch(/ranked\.|best\./);
  });

  it("ステージの遊びは、ランキングの種(ranked.take)を使わない", () => {
    const seedFn = main.slice(main.indexOf("new Game("), main.indexOf("(state, record)"));
    expect(seedFn).toMatch(/mode\.kind !== "attack"\) return randomSeed\(\)/);
    // ?seed= の消費(firstSeed = null)は、ステージを分けたあとにだけある。
    expect(seedFn.indexOf("firstSeed = null")).toBeGreaterThan(seedFn.indexOf("randomSeed()"));
    expect(seedFn).toMatch(/ranked\.take\(forced\)/);
  });

  it("クリア後に「次へ」が出るときは、フォーカスを「次へ」に置く", () => {
    expect(main).toMatch(/\(nextButton\.hidden \? againButton : nextButton\)\.focus\(\)/);
  });

  it("クリア済みはこの端末に残すだけ(API の client を渡さない)", () => {
    expect(main).toMatch(/new ClearKeeper\(storage, RULE_VERSION\)/);
    expect(main).toMatch(/clears\.mark\(state\.stage\)/);
  });

  it("押した場所の判定と、倍率は、いま出している配置で行う", () => {
    expect(main).toMatch(/hitSlot\([\s\S]*?shownLayout/);
    expect(main).toMatch(/scaleFor\(innerWidth, innerHeight, shownLayout\)/);
  });
});

describe("区画の数をハードコードしない", () => {
  it("区画数の定数(SLOT_COUNT・GREENHOUSE)を、画面のコードで使わない。PLACE_COUNT は従来の花畑の既定値だけ", () => {
    for (const [path, text] of sources) {
      const code = withoutComments(text);
      expect(code, path).not.toMatch(/\bSLOT_COUNT\b|\bGREENHOUSE\b/);
      if (/\bPLACE_COUNT\b/.test(code)) expect(path).toBe("./view.ts");
    }
  });

  it("index.html に、ステージの選び・次へ・戻るがある", () => {
    const h = Object.values(html as Record<string, string>)[0] ?? "";
    expect(h).toMatch(/#to-attack-bar\s*\{[^}]*margin-right:\s*auto/);
    for (const id of ["stage-list", "next", "to-attack", "to-attack-bar", "to-title"]) {
      expect(h).toContain(`id="${id}"`);
    }
  });
});
