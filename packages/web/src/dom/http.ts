import type { FetchLike } from "../api";

/** ブラウザの fetch を取り出す。通信を始める場所は、ここだけ。 */
export const browserFetch: FetchLike = (input, init) => fetch(input, init);
