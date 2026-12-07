import {
  GREENHOUSE,
  PLACE_COUNT,
  createInitialState,
  step,
  type Op,
  type State,
} from "@hanare/rules";

/**
 * 1回のプレイ。種、ルールの状態、操作の記録、案内した時点のターンの覚えを持つ。
 * 画面にも時刻にも触れない。ルールは `step` に任せ、ここでは再実装しない。
 */
export class Session {
  readonly seed: number;
  #state: State;
  readonly #record: Op[] = [];
  /** 区画ごとに、案内した直後の state.turn。 */
  readonly #guidedAt: (number | null)[] = Array.from({ length: PLACE_COUNT }, () => null);

  constructor(seed: number) {
    this.seed = seed;
    this.#state = createInitialState(seed);
  }

  get state(): State {
    return this.#state;
  }

  /** 有効な操作だけが順に並ぶ。外へ返すのは複製。 */
  get record(): readonly Op[] {
    return [...this.#record];
  }

  /** 区画 0〜7、温室 8 へ案内する。使用中・範囲外・終了後は何も変えず false。 */
  place(slot: number): boolean {
    if (!Number.isInteger(slot) || slot < 0 || slot > GREENHOUSE) return false;
    if (this.#state.occupancy[slot] !== null) return false;
    if (!this.#apply(slot)) return false;
    this.#guidedAt[slot] = this.#state.turn;
    return true;
  }

  /** 待たせる。終了後は何も変えず false。 */
  wait(): boolean {
    return this.#apply("w");
  }

  /** 時間切れ。画面が計った結果を渡す。終了後は何も変えず false。 */
  timeout(): boolean {
    return this.#apply("t");
  }

  /** 案内してから進んだターン数。空きの区画は null。終了後も値は残る。 */
  elapsedAt(slot: number): number | null {
    const guidedAt = this.#guidedAt[slot];
    if (guidedAt === undefined || guidedAt === null || this.#state.occupancy[slot] === null) {
      return null;
    }
    return this.#state.turn - guidedAt;
  }

  #apply(op: Op): boolean {
    const result = step(this.#state, op);
    if (!result.valid) return false;
    this.#state = result.state;
    this.#record.push(op);
    return true;
  }
}
