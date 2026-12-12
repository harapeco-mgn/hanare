/** 共有カードの画像のファイル名。絵を変えるときは版を上げて改名する(X は URL ごとに長く覚える)。 */
export const OGP_IMAGE_FILE = "ogp-v1.png";
export const OGP_IMAGE_ALT = "色とりどりの花畑と温室を描いたドット絵";
export const OGP_IMAGE_WIDTH = 1200;
export const OGP_IMAGE_HEIGHT = 630;
/** index.html の、URL に依存する meta を差し込む位置の目印。 */
export const OGP_MARKER = "<!-- ogp:site -->";

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** サイトの URL を origin に正規化する(末尾は `/`)。不正なら例外。 */
function normalizeSiteUrl(value: string): string {
  if (/[\s"'<>\\?#]/.test(value) || value.includes("@")) {
    throw new Error("VITE_SITE_URL に使えない文字があります");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("VITE_SITE_URL が URL として読めません");
  }
  if (url.protocol !== "https:" || url.hostname === "") {
    throw new Error("VITE_SITE_URL は https:// で始まる必要があります");
  }
  if (url.username !== "" || url.password !== "" || url.pathname !== "/") {
    throw new Error("VITE_SITE_URL にはパスや認証情報を含められません");
  }
  return `${url.origin}/`;
}

function metaTags(origin: string): string {
  const image = `${origin}${OGP_IMAGE_FILE}`;
  const alt = escapeAttr(OGP_IMAGE_ALT);
  return [
    `<meta property="og:url" content="${escapeAttr(origin)}" />`,
    `<meta property="og:image" content="${escapeAttr(image)}" />`,
    `<meta property="og:image:alt" content="${alt}" />`,
    `<meta property="og:image:width" content="${OGP_IMAGE_WIDTH}" />`,
    `<meta property="og:image:height" content="${OGP_IMAGE_HEIGHT}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta name="twitter:image" content="${escapeAttr(image)}" />`,
    `<meta name="twitter:image:alt" content="${alt}" />`,
  ].join("\n    ");
}

/**
 * index.html の目印を、URL に依存する meta に置き換える。
 * siteUrl が未設定・空なら、目印を消すだけで何も差し込まない。値が不正なら例外(ビルドを止める)。
 */
export function injectOgp(html: string, siteUrl: string | undefined): string {
  if (siteUrl === undefined || siteUrl === "") return html.replace(OGP_MARKER, "");
  const origin = normalizeSiteUrl(siteUrl);
  if (!html.includes(OGP_MARKER)) throw new Error(`index.html に ${OGP_MARKER} がありません`);
  return html.replace(OGP_MARKER, () => metaTags(origin));
}
