import type { Painter } from "../painter";
import { toRgba, type Sprite } from "../sprite";

const cache = new Map<Sprite, HTMLCanvasElement>();

function bitmapOf(sprite: Sprite): HTMLCanvasElement {
  let bitmap = cache.get(sprite);
  if (bitmap === undefined) {
    bitmap = document.createElement("canvas");
    bitmap.width = sprite.width;
    bitmap.height = sprite.height;
    const image = new ImageData(toRgba(sprite), sprite.width, sprite.height);
    bitmap.getContext("2d")?.putImageData(image, 0, 0);
    cache.set(sprite, bitmap);
  }
  return bitmap;
}

/** canvas に描く窓口。座標は元の絵のドット単位で、scale 倍に拡大する。 */
export function canvasPainter(ctx: CanvasRenderingContext2D, scale: number): Painter {
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = false;
  return {
    polygon(points, color) {
      ctx.fillStyle = color;
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
    },
    sprite(sprite, x, y) {
      ctx.drawImage(bitmapOf(sprite), x, y);
    },
    text(text, x, y, style) {
      ctx.font = `bold ${style.size}px system-ui, sans-serif`;
      ctx.fillStyle = style.color;
      ctx.textAlign = style.align;
      ctx.textBaseline = "middle";
      ctx.fillText(text, x, y);
    },
  };
}
