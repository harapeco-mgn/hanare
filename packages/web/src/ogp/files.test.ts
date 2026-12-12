import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OGP_IMAGE_FILE, OGP_MARKER, injectOgp } from "./inject";
import { readPngSize } from "./png";
import { texts } from "../texts";

const html = (
  Object.values(
    import.meta.glob("../../index.html", { query: "?raw", import: "default", eager: true }),
  ) as string[]
)[0] as string;
const wordFiles = import.meta.glob("../../../../scripts/forbidden-words.txt", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const png = readFileSync(new URL(`../../public/${OGP_IMAGE_FILE}`, import.meta.url).pathname);

describe("public/ogp-v1.png", () => {
  it("PNG の署名と、1200×630、300KB 以下", () => {
    expect(Array.from(png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(readPngSize(png)).toEqual({ width: 1200, height: 630 });
    expect(png.length).toBeLessThanOrEqual(300 * 1024);
  });

  it("injectOgp が参照するファイル名と実ファイル名が一致する", () => {
    expect(injectOgp(html, "https://abc.example")).toContain(`/${OGP_IMAGE_FILE}"`);
  });
});

describe("readPngSize", () => {
  it("PNG でないものや短いものは null", () => {
    expect(readPngSize(new Uint8Array(100))).toBeNull();
    expect(readPngSize(new Uint8Array(3))).toBeNull();
    const bad = Uint8Array.from(png);
    bad[12] = 0x58; // IHDR でない
    expect(readPngSize(bad)).toBeNull();
  });
});

const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length;

describe("index.html の静的な meta", () => {
  it.each([
    /<title>花れ離れ<\/title>/g,
    /property="og:title" content="[^"]+"/g,
    /property="og:description"\s+content="[^"]+"/g,
    /property="og:type" content="website"/g,
    /property="og:locale" content="ja_JP"/g,
    /name="twitter:card" content="summary_large_image"/g,
    /name="twitter:title" content="[^"]+"/g,
    /name="twitter:description"\s+content="[^"]+"/g,
  ])("%s が 1 つある", (re) => {
    expect(count(html, re)).toBe(1);
  });

  it("og:title・twitter:title は texts.shareTitle と一致する", () => {
    expect(html).toContain(`property="og:title" content="${texts.shareTitle}"`);
    expect(html).toContain(`name="twitter:title" content="${texts.shareTitle}"`);
  });

  it("目印は 1 つで、og:url・og:image は静的に書かれていない", () => {
    expect(count(html, new RegExp(OGP_MARKER, "g"))).toBe(1);
    expect(html).not.toMatch(/og:url|og:image|twitter:image/);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });
});

describe("禁止語", () => {
  const words = ["隣", "水", "しずく"];
  const fileWords = Object.values(wordFiles)
    .flatMap((t) => t.split("\n"))
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  it("index.html と差し込み後の出力に入らない(禁止語の一覧があるときはそれも)", () => {
    for (const text of [html, injectOgp(html, "https://abc.example")]) {
      for (const word of [...words, ...fileWords]) expect(text).not.toContain(word);
    }
  });
});
