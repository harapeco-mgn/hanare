import type { Sprite } from "./sprite";

/** 入れ子の絵の集まりから、絵をすべて取り出す(配列・オブジェクトをたどる)。 */
export function collectSprites(group: unknown): Sprite[] {
  if (typeof group !== "object" || group === null) return [];
  if ("palette" in group && "pixels" in group) return [group as Sprite];
  return Object.values(group).flatMap(collectSprites);
}

/** 色の文字列をそろえる(小文字にし、`#abc` は `#aabbcc` に展開)。大文字小文字の違いを別の色にしない。 */
export function normalizeColor(css: string): string {
  const c = css.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
  return short !== null ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : c;
}

/** 絵の使用色(画素が実際に指している色)ごとの画素数。透明は数えない。 */
export function paletteUsage(all: readonly Sprite[]): ReadonlyMap<string, number> {
  const usage = new Map<string, number>();
  for (const sprite of all) {
    for (const index of sprite.pixels) {
      const raw = sprite.palette[index] ?? null;
      if (raw === null) continue;
      const color = normalizeColor(raw);
      usage.set(color, (usage.get(color) ?? 0) + 1);
    }
  }
  return usage;
}

/** 使用色の数。 */
export function colorCount(all: readonly Sprite[]): number {
  return paletteUsage(all).size;
}
