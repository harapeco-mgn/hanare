import type { StorageLike } from "../best";

/** ブラウザの保存先を取り出す。使えない環境(取り出しで例外)は「窓口なし」。 */
export function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
