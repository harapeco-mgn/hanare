import { texts } from "./texts";

/** 開く関数の形(画面側が window.open を渡す)。 */
export type Opener = (url: string, target: string, features: string) => unknown;

/** 遊べるサイトの URL。http(s) 以外・不正な値は null。クエリとハッシュは捨てる。 */
export function siteUrl(href: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(href);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const path = parsed.pathname.replace(/(^|\/)index\.html$/, "$1");
  return `${parsed.origin}${path}`;
}

/** 投稿文。引数は人数と URL だけ(名前・種・記録は渡せない)。 */
export function shareText(served: number, url: string): string {
  return `${texts.shareTitle}\n${texts.served(served)}\n${url}`;
}

/** 投稿画面を開く共有リンク。 */
export function shareIntentUrl(served: number, url: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(shareText(served, url))}`;
}

/**
 * 「Xに投稿」を押したときの処理。押した処理の中で同期的に開く(待ちを挟まない)。
 * 使えない間・URL が無いときは何もしない。
 */
export function shareClick(
  open: Opener,
  enabled: boolean,
  served: number,
  url: string | null,
): boolean {
  if (!enabled || url === null) return false;
  open(shareIntentUrl(served, url), "_blank", "noopener");
  return true;
}
