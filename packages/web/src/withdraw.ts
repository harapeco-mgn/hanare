import type { Account, WithdrawOutcome } from "./account";
import { accountTexts } from "./accountTexts";

export type WithdrawStage = "idle" | "input" | "confirm";

/**
 * 退会の手順。「パスワードを入れる → 確認 → 送る」の確認を 1 回挟み、確認の前には API を呼ばない。
 * DOM にも保存領域にも触れない。パスワードはここに持たず、送る瞬間に引数で受け取る。
 */
export class WithdrawFlow {
  #stage: WithdrawStage = "idle";
  readonly #account: Account;

  constructor(account: Account) {
    this.#account = account;
  }

  get stage(): WithdrawStage {
    return this.#stage;
  }

  /** 退会の画面を開いた。ログインしていなければ始められない。 */
  start(): boolean {
    if (this.#account.user === null) return false;
    this.#stage = "input";
    return true;
  }

  /** 入力から確認へ進む。ここでは通信しない。 */
  toConfirm(password: string): { ok: true } | { ok: false; message: string } {
    if (this.#stage !== "input") return { ok: false, message: accountTexts.server };
    if (password === "") return { ok: false, message: accountTexts.passwordRequired };
    this.#stage = "confirm";
    return { ok: true };
  }

  /** 確認から入力へ戻る(やめる)。 */
  back(): void {
    if (this.#stage === "confirm") this.#stage = "input";
  }

  reset(): void {
    this.#stage = "idle";
  }

  /** 確認のあとでだけ送る。成功したら手順を終え、失敗したら戻り先に合わせて段階を戻す。 */
  async submit(password: string): Promise<WithdrawOutcome> {
    if (this.#stage !== "confirm") {
      return { ok: false, message: accountTexts.server, next: "input" };
    }
    const r = await this.#account.withdraw(password);
    if (r.ok || r.next === "login") this.#stage = "idle";
    else if (r.next === "input") this.#stage = "input";
    return r;
  }
}
