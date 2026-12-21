/** ドット絵。パレットの 0 番は透明(null)、ほかは "#rrggbb"。 */
export interface Sprite {
  readonly width: number;
  readonly height: number;
  readonly palette: readonly (string | null)[];
  /** 行ごとに左から並べた、パレットの番号。長さは width × height。 */
  readonly pixels: readonly number[];
}

/** ピクセルの配列を RGBA(1ピクセル4バイト)に変換する。範囲外の番号は透明にする。 */
export function toRgba(sprite: Sprite): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(sprite.width * sprite.height * 4);
  sprite.pixels.forEach((index, i) => {
    const color = sprite.palette[index] ?? null;
    if (color === null) return;
    out[i * 4] = parseInt(color.slice(1, 3), 16);
    out[i * 4 + 1] = parseInt(color.slice(3, 5), 16);
    out[i * 4 + 2] = parseInt(color.slice(5, 7), 16);
    out[i * 4 + 3] = 255;
  });
  return out;
}

/** 文字の並びから作る。`.` は透明、`0`〜`9` と `a`〜`z` はパレットの番号(1〜)。 */
export function fromRows(rows: readonly string[], palette: readonly (string | null)[]): Sprite {
  const width = rows[0]?.length ?? 0;
  const pixels = rows.flatMap((row) => [...row].map((ch) => (ch === "." ? 0 : parseInt(ch, 36))));
  return { width, height: rows.length, palette, pixels };
}

/** 四角で塗って作る描き手。後から描いたものが上に重なる。 */
export class Canvas {
  readonly pixels: number[];
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = Array.from({ length: width * height }, () => 0);
  }

  rect(x: number, y: number, w: number, h: number, color: number): this {
    for (let yy = Math.max(0, y); yy < Math.min(this.height, y + h); yy++) {
      for (let xx = Math.max(0, x); xx < Math.min(this.width, x + w); xx++) {
        this.pixels[yy * this.width + xx] = color;
      }
    }
    return this;
  }

  done(palette: readonly (string | null)[]): Sprite {
    return { width: this.width, height: this.height, palette, pixels: [...this.pixels] };
  }
}

const mirrored = new WeakMap<Sprite, Sprite>();

/** 左右を入れ替えた絵(左へ歩く人用)。同じ絵からは同じ物を返す。 */
export function mirror(sprite: Sprite): Sprite {
  let out = mirrored.get(sprite);
  if (out === undefined) {
    const pixels: number[] = [];
    for (let y = 0; y < sprite.height; y++) {
      for (let x = sprite.width - 1; x >= 0; x--)
        pixels.push(sprite.pixels[y * sprite.width + x] as number);
    }
    out = { ...sprite, pixels };
    mirrored.set(sprite, out);
  }
  return out;
}
