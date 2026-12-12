import { describe, expect, it } from "vitest";
import { OGP_HEIGHT, OGP_WIDTH, renderOgp } from "./compose";

const source = (
  Object.values(
    import.meta.glob("./compose.ts", { query: "?raw", import: "default", eager: true }),
  ) as string[]
)[0] as string;

describe("renderOgp", () => {
  const image = renderOgp();

  it("1200×630 の RGBA を返す", () => {
    expect(image.width).toBe(OGP_WIDTH);
    expect(image.height).toBe(OGP_HEIGHT);
    expect(image.rgba.length).toBe(1200 * 630 * 4);
  });

  it("決定的(2 回呼んで同じ内容)", () => {
    expect(Array.from(renderOgp().rgba)).toEqual(Array.from(image.rgba));
  });

  it("全ピクセルが不透明", () => {
    for (let i = 3; i < image.rgba.length; i += 4) {
      if (image.rgba[i] !== 255) throw new Error(`alpha が 255 でない: ${i}`);
    }
  });

  it("青系の面がない(B が最大の色が全体の 5% 以下)", () => {
    const counts = new Map<number, number>();
    for (let i = 0; i < image.rgba.length; i += 4) {
      const r = image.rgba[i] as number;
      const g = image.rgba[i + 1] as number;
      const b = image.rgba[i + 2] as number;
      if (b > r && b > g) {
        const key = (r << 16) | (g << 8) | b;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    for (const n of counts.values()) expect(n / (1200 * 630)).toBeLessThanOrEqual(0.05);
  });

  it("人のスプライトと people・walk を使わない", () => {
    const imports = source.match(/^import .*$/gm) ?? [];
    expect(imports.join("\n")).not.toMatch(/people|walk/);
    expect(source).not.toMatch(/sprites\.(side|front|walk|shrug|bubble|counter)/);
    expect(source).toMatch(/sprites\.flowers/);
  });
});
