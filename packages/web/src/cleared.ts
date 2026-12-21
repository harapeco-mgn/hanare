import { STAGE_IDS, type StageId } from "@hanare/rules";
import { parseCleared } from "./course";
import type { StorageLike } from "./best";

/** 保存の名前は版ごとに分ける(ベスト記録と同じ流儀)。 */
export function clearedKey(ruleVersion: number | string): string {
  return `hanare.cleared.v${ruleVersion}`;
}

/**
 * ステージのクリア済みの記録。ブラウザの保存だけに置き、ランキングにも API にも送らない。
 * 保存に失敗しても例外を外へ出さず、そのページの間はメモリ上の値を使う。
 */
export class ClearKeeper {
  readonly #storage: StorageLike | null;
  readonly #key: string;
  readonly #memory = new Set<StageId>();

  constructor(storage: StorageLike | null, ruleVersion: number | string) {
    this.#storage = storage;
    this.#key = clearedKey(ruleVersion);
  }

  #stored(): Set<StageId> {
    try {
      return parseCleared(this.#storage?.getItem(this.#key));
    } catch {
      return new Set();
    }
  }

  /** 保存済みとメモリの和。 */
  get cleared(): ReadonlySet<StageId> {
    return new Set([...this.#stored(), ...this.#memory]);
  }

  /** クリアに入った 1 回だけ呼ぶ。 */
  mark(stage: StageId): void {
    this.#memory.add(stage);
    const all = new Set([...this.#stored(), stage]);
    try {
      this.#storage?.setItem(this.#key, STAGE_IDS.filter((id) => all.has(id)).join(","));
    } catch {
      // 保存できなくても遊びは止めない。
    }
  }
}
