/** `localStorage` と同じ形の、読み書きだけの窓口。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** 保存の名前は版ごとに分ける。 */
export function bestKey(ruleVersion: number | string): string {
  return `hanare.best.v${ruleVersion}`;
}

/** 非負の整数の10進文字列(6桁まで)だけを採用する。それ以外はベスト無し。 */
export function parseBest(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.length > 6) return null;
  return /^(0|[1-9][0-9]{0,5})$/.test(raw) ? Number(raw) : null;
}

export interface BestResult {
  /** 表示するベスト。まだ無ければ null。 */
  readonly best: number | null;
  /** 以前のベスト(1以上)を上回った。 */
  readonly improved: boolean;
}

/**
 * ベスト記録。保存先は注入された窓口(無くてもよい)。
 * 保存に失敗しても例外を外へ出さず、そのページの間はメモリ上の値を使う。
 */
export class BestKeeper {
  readonly #storage: StorageLike | null;
  readonly #key: string;
  #memory = 0;

  constructor(storage: StorageLike | null, ruleVersion: number | string) {
    this.#storage = storage;
    this.#key = bestKey(ruleVersion);
  }

  #stored(): number {
    try {
      return parseBest(this.#storage?.getItem(this.#key)) ?? 0;
    } catch {
      return 0;
    }
  }

  /** 保存済みとメモリのうち大きい方。1以上だけが「ある」。 */
  get best(): number | null {
    const value = Math.max(this.#stored(), this.#memory);
    return value >= 1 ? value : null;
  }

  /** 終了に入った1回だけ呼ぶ。点数が上回ったときだけ書く。 */
  submit(score: number): BestResult {
    const before = Math.max(this.#stored(), this.#memory);
    if (!Number.isInteger(score) || score <= before) {
      return { best: before >= 1 ? before : null, improved: false };
    }
    this.#memory = score;
    try {
      this.#storage?.setItem(this.#key, String(score));
    } catch {
      // 保存できなくても遊びは止めない。
    }
    return { best: score, improved: before >= 1 };
  }
}
