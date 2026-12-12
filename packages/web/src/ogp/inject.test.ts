import { describe, expect, it } from "vitest";
import { injectOgp, OGP_IMAGE_FILE, OGP_MARKER } from "./inject";

const page = `<head>\n    <title>x</title>\n    ${OGP_MARKER}\n  </head>`;
const forbidden = ["og:url", "og:image", "twitter:image", "alt"];

describe("injectOgp(有効な URL)", () => {
  const out = injectOgp(page, "https://abc.example");

  it("絶対 URL の og:url・og:image・twitter:image を入れる", () => {
    expect(out).toContain('property="og:url" content="https://abc.example/"');
    expect(out).toContain(`property="og:image" content="https://abc.example/${OGP_IMAGE_FILE}"`);
    expect(out).toContain(`name="twitter:image" content="https://abc.example/${OGP_IMAGE_FILE}"`);
  });

  it("alt・寸法・種類も入り、目印は残らない", () => {
    expect(out).toContain("色とりどりの花畑と温室を描いたドット絵");
    expect(out).toContain('property="og:image:alt"');
    expect(out).toContain('name="twitter:image:alt"');
    expect(out).toContain('property="og:image:width" content="1200"');
    expect(out).toContain('property="og:image:height" content="630"');
    expect(out).toContain('property="og:image:type" content="image/png"');
    expect(out).not.toContain(OGP_MARKER);
  });

  it("末尾の / があっても同じ。ポートは残す", () => {
    expect(injectOgp(page, "https://abc.example/")).toBe(out);
    expect(injectOgp(page, "https://abc.example:8443")).toContain("https://abc.example:8443/");
  });
});

describe("injectOgp(未設定)", () => {
  it.each([undefined, ""])("%j では何も差し込まない", (value) => {
    const out = injectOgp(page, value);
    for (const word of forbidden) expect(out).not.toContain(word);
    for (const word of ["%", "undefined", "null", OGP_MARKER]) expect(out).not.toContain(word);
  });
});

describe("injectOgp(不正な値)", () => {
  it.each([
    "http://abc.example",
    "javascript:alert(1)",
    "https://u:p@abc.example",
    "https://abc.example/path",
    "https://abc.example/?q=1",
    "https://abc.example/#h",
    "https://abc.example/?",
    "https://abc example",
    " ",
    'https://abc.example"',
    'https://a.example"><script>alert(1)</script>',
    "abc.example",
    "https://",
  ])("%j は例外でビルドを止める", (value) => {
    expect(() => injectOgp(page, value)).toThrow();
  });

  it("目印がなければ、値があるときは例外", () => {
    expect(() => injectOgp("<head></head>", "https://abc.example")).toThrow();
  });
});
