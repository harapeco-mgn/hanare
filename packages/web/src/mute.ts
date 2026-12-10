import type { StorageLike } from "./best";

/** 保存の名前はルールの版に依存させない。 */
export function muteKey(): string {
  return "hanare.mute.v1";
}

/** "1"(音なし)と "0"(音あり)だけを採用する。それ以外は無効。 */
export function parseMute(raw: unknown): boolean | null {
  if (raw === "1") return true;
  if (raw === "0") return false;
  return null;
}

/**
 * 音なしの状態。保存先は注入された窓口(無くてもよい)。
 * 保存に失敗しても例外を外へ出さず、そのページの間はメモリ上の値を使う。
 */
export class MuteKeeper {
  readonly #storage: StorageLike | null;
  #muted: boolean;

  constructor(storage: StorageLike | null) {
    this.#storage = storage;
    let stored: boolean | null = null;
    try {
      stored = parseMute(storage?.getItem(muteKey()));
    } catch {
      stored = null;
    }
    this.#muted = stored ?? false;
  }

  get muted(): boolean {
    return this.#muted;
  }

  toggle(): boolean {
    this.#muted = !this.#muted;
    try {
      this.#storage?.setItem(muteKey(), this.#muted ? "1" : "0");
    } catch {
      // 保存できなくても遊びは止めない。
    }
    return this.#muted;
  }
}
