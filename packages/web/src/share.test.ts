import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { resultAppearsAt, resultTiming } from "./blackout";
import { shareClick, shareIntentUrl, shareText, siteUrl } from "./share";
import { allTexts, texts } from "./texts";

const SITE = "https://x.example/";

// X の重み付き長さ(保守的): URL は 23、ASCII は 1、それ以外は 2。テスト側で別に数える。
function weightedLength(text: string): number {
  let total = 0;
  for (const part of text.split(/(https?:\/\/\S+)/)) {
    if (/^https?:\/\//.test(part)) total += 23;
    else for (const ch of part) total += ch.charCodeAt(0) < 128 ? 1 : 2;
  }
  return total;
}

describe("shareText", () => {
  it.each([0, 1, 35, 999999])("題名・人数・URL をこの順に並べる(%i人)", (n) => {
    expect(shareText(n, SITE)).toBe(
      `花れ離れ 〜男たちの暗黙の了解〜\n摘み終えた人 ${n}人\n${SITE}`,
    );
  });

  it("名前・種・記録に当たる文字を含まない", () => {
    const text = shareText(3, "https://x.example/sub/");
    for (const word of ["seed", "name", "best", "ベスト"]) expect(text).not.toContain(word);
  });

  it("避ける言葉と「隣」を含まない", () => {
    for (const n of [0, 1, 35, 999999]) expect(shareText(n, SITE)).not.toContain("隣");
  });
});

describe("shareIntentUrl", () => {
  it("投稿画面の共有リンクで、text を復号すると投稿文に戻る", () => {
    const url = shareIntentUrl(12, SITE);
    expect(url.startsWith("https://x.com/intent/post?text=")).toBe(true);
    expect(new URL(url).searchParams.get("text")).toBe(shareText(12, SITE));
  });

  it("& # ? 改行を含む URL でも値が変わらない", () => {
    const tricky = "https://x.example/a?b=1&c=2#d";
    const url = shareIntentUrl(5, tricky);
    expect(new URL(url).searchParams.get("text")).toBe(shareText(5, tricky));
    expect(new URL(url).searchParams.getAll("c")).toEqual([]);
    expect(new URL(url).hash).toBe("");
    expect(url).not.toContain("\n");
  });
});

describe("文字数の上限", () => {
  it("境界の人数で 280 以下", () => {
    for (const n of [0, 1, 9, 10, 99, 100, 999999]) {
      expect(weightedLength(shareText(n, SITE))).toBeLessThanOrEqual(280);
    }
  });

  it("長い URL も 23 として数える", () => {
    const long = `https://x.example/${"a".repeat(500)}`;
    expect(weightedLength(shareText(999999, long))).toBeLessThanOrEqual(280);
  });

  it("0〜999999 のどの人数でも 280 以下", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 999999 }), (n) => {
        return weightedLength(shareText(n, SITE)) <= 280;
      }),
      { numRuns: 100 },
    );
  }, 2000);
});

describe("siteUrl", () => {
  it.each([
    ["https://x.example/", "https://x.example/"],
    ["https://x.example/index.html?seed=1#a", "https://x.example/"],
    ["https://x.example/sub/?seed=1", "https://x.example/sub/"],
    ["https://x.example/sub/index.html", "https://x.example/sub/"],
    ["http://localhost:5173/", "http://localhost:5173/"],
    ["file:///tmp/index.html", null],
    ["ftp://x.example/", null],
    ["not a url", null],
    ["", null],
  ])("%s", (href, expected) => {
    expect(siteUrl(href)).toBe(expected);
  });

  it("種などのクエリ・ハッシュは出力に残らない", () => {
    expect(siteUrl("https://x.example/?seed=12345&name=a#frag")).toBe("https://x.example/");
  });
});

describe("shareClick", () => {
  const calls = () => {
    const log: unknown[][] = [];
    return { log, open: (...args: unknown[]) => void log.push(args) };
  };

  it("使えるときは、その場で 1 回だけ、noopener で開く", () => {
    const { log, open } = calls();
    expect(shareClick(open, true, 7, SITE)).toBe(true);
    expect(log).toEqual([[shareIntentUrl(7, SITE), "_blank", "noopener"]]);
  });

  it("使えないとき・URL が無いときは開かない", () => {
    const { log, open } = calls();
    expect(shareClick(open, false, 7, SITE)).toBe(false);
    expect(shareClick(open, true, 7, null)).toBe(false);
    expect(log).toEqual([]);
  });
});

describe("誤タップ防止(結果が出てから 500ms)", () => {
  it.each([false, true])("動きを減らす設定=%s でも 499ms は開かず 500ms で開く", (reduced) => {
    const appears = resultAppearsAt("timeout", reduced);
    for (const [after, expected] of [
      [499, false],
      [500, true],
    ] as const) {
      const opened: unknown[] = [];
      const enabled = resultTiming("timeout", appears + after, reduced).againEnabled;
      shareClick((...a) => opened.push(a), enabled, 4, SITE);
      expect(opened.length, `${after}ms`).toBe(expected ? 1 : 0);
    }
  });
});

describe("文言", () => {
  it("ラベルと題名", () => {
    expect(texts.share).toBe("Xに投稿");
    expect(texts.shareTitle).toBe("花れ離れ 〜男たちの暗黙の了解〜");
  });

  it("追加した文字列に避ける言葉が無い", () => {
    for (const text of [...allTexts(), shareText(1, SITE)]) {
      for (const word of ["隣", "水", "しずく"]) expect(text, text).not.toContain(word);
    }
    expect(allTexts()).toContain("Xに投稿");
  });
});

const wordFiles = import.meta.glob("../../../scripts/forbidden-words.txt", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("禁止語の一覧(あるときだけ。CI では check:harness が見る)", () => {
  it("投稿文と全文字列に入らない", () => {
    const words = Object.values(wordFiles)
      .flatMap((t) => t.split("\n"))
      .map((l) => l.trim())
      .filter((l) => l !== "" && !l.startsWith("#"));
    for (const word of words) {
      for (const text of [...allTexts(), shareText(35, SITE)]) expect(text).not.toContain(word);
    }
  });
});

const raw = import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true });
const sources = Object.entries(raw as Record<string, string>).filter(
  ([path]) => !path.endsWith(".test.ts"),
);
const strip = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("ソースの走査(共有)", () => {
  it("空振りしていない", () => {
    const names = sources.map(([p]) => p);
    expect(names).toContain("./share.ts");
    expect(names).toContain("./dom/main.ts");
  });

  it("配信先のドメインを直書きしない", () => {
    for (const [path, text] of sources) expect(text, path).not.toContain("cloudfront.net");
  });

  it("通信は開く操作と、API の呼び出しだけ(XMLHttpRequest・sendBeacon・画像などは使わない)", () => {
    for (const [path, text] of sources) {
      expect(strip(text), path).not.toMatch(
        /XMLHttpRequest|sendBeacon|new\s+Image\s*\(|WebSocket|EventSource/,
      );
    }
  });

  it("fetch を呼ぶのは dom/http.ts だけ(クライアントには差し替え可能な形で渡す)", () => {
    const users = sources
      .filter(([, text]) => /\bfetch\s*\(/.test(strip(text)))
      .map(([path]) => path);
    expect(users).toEqual(["./dom/http.ts"]);
  });

  it("クリックの処理に待ちを挟まない", () => {
    const share = strip(sources.find(([p]) => p === "./share.ts")?.[1] ?? "");
    expect(share).not.toMatch(/\bawait\b|setTimeout|Promise/);
  });
});
