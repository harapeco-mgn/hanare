export interface Hsl {
  /** 色相(0〜360)。 */
  readonly h: number;
  /** 彩度(0〜1)。 */
  readonly s: number;
  /** 明度(0〜1)。 */
  readonly l: number;
}

/** `#rrggbb` か `rgb(a)(r, g, b, …)` を HSL にする。読めなければ null。 */
export function hslOf(css: string): Hsl | null {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(css);
  const fn = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css);
  const parts = hex !== null ? hex.slice(1).map((v) => parseInt(v, 16)) : fn?.slice(1).map(Number);
  if (parts === undefined || parts.length < 3) return null;
  const [r, g, b] = parts.map((v) => (v ?? 0) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  const raw = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (raw * 60 + 360) % 360, s, l };
}

/** 青系(色相が 190〜260 度で、はっきり色づいている)か。灰色に近いものは色相を問わない。 */
export function isBluish(css: string): boolean {
  const c = hslOf(css);
  return c !== null && c.s >= 0.08 && c.h >= 190 && c.h <= 260;
}

/** 紫がかった灰色(色相 270〜330 度、彩度が低く、青系でない)か。 */
export function isPurplishGray(css: string): boolean {
  const c = hslOf(css);
  return c !== null && c.h >= 270 && c.h <= 330 && c.s > 0.05 && c.s <= 0.35 && !isBluish(css);
}
