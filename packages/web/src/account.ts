import type { ApiClient } from "./api";
import { accountTexts, failureMessage } from "./accountTexts";

export const NAME_MIN = 1;
export const NAME_MAX = 12;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export interface User {
  userId: string;
  displayName: string;
}

export type Outcome<T = object> = ({ ok: true } & T) | { ok: false; message: string };

function len(s: string): number {
  return [...s].length;
}

/** 登録の入力を先に検査する(サーバーも同じ範囲で検査する)。問題がなければ null。 */
export function registerProblem(name: string, password: string): string | null {
  const n = len(name.trim());
  if (n < NAME_MIN || n > NAME_MAX) return accountTexts.invalidName;
  const p = len(password);
  if (p < PASSWORD_MIN || p > PASSWORD_MAX) return accountTexts.invalidPassword;
  return null;
}

/**
 * アカウントの操作と、ログイン状態(メモリだけ)。DOM にも保存領域にも触れない。
 * パスワードと復旧コードは、受け取った引数と応答の中だけで扱い、ここには残さない。
 * 通信中の二重送信は、2 回目を送らずに断る。
 */
export class Account {
  #user: User | null = null;
  #busy = false;
  readonly #client: ApiClient;

  constructor(client: ApiClient) {
    this.#client = client;
  }

  get user(): User | null {
    return this.#user;
  }

  get busy(): boolean {
    return this.#busy;
  }

  async #guard<R>(run: () => Promise<R>): Promise<R | { ok: false; message: string }> {
    if (this.#busy) return { ok: false, message: accountTexts.sending };
    this.#busy = true;
    try {
      return await run();
    } finally {
      this.#busy = false;
    }
  }

  /** 登録。成功したら、同じ入力でそのままログインも試す(失敗しても復旧コードは返す)。 */
  register(
    name: string,
    password: string,
  ): Promise<Outcome<{ recoveryCode: string; loggedIn: boolean }>> {
    return this.#guard(async () => {
      const trimmed = name.trim();
      const problem = registerProblem(trimmed, password);
      if (problem !== null) return { ok: false, message: problem };
      const made = await this.#client.register(trimmed, password);
      if (!made.ok) return { ok: false, message: failureMessage(made, "register") };
      const login = await this.#client.login(trimmed, password);
      if (login.ok) this.#user = { userId: login.data.userId, displayName: login.data.displayName };
      return { ok: true, recoveryCode: made.data.recoveryCode, loggedIn: login.ok };
    });
  }

  login(name: string, password: string): Promise<Outcome<{ user: User }>> {
    return this.#guard(async () => {
      const trimmed = name.trim();
      if (trimmed === "") return { ok: false, message: accountTexts.nameRequired };
      if (password === "") return { ok: false, message: accountTexts.passwordRequired };
      const r = await this.#client.login(trimmed, password);
      if (!r.ok) return { ok: false, message: failureMessage(r, "login") };
      this.#user = { userId: r.data.userId, displayName: r.data.displayName };
      return { ok: true, user: this.#user };
    });
  }

  /** サーバーから「ログインしていない」と返されたとき、画面側のログイン状態も外す(クッキーが切れている)。 */
  expire(): void {
    this.#user = null;
  }

  /** 失敗(通信できなかった等)のときは、クッキーが残っているかもしれないので、ログイン中のままにする。 */
  logout(): Promise<Outcome> {
    return this.#guard(async () => {
      const r = await this.#client.logout();
      if (!r.ok) return { ok: false, message: failureMessage(r, "logout") };
      this.#user = null;
      return { ok: true };
    });
  }

  /** 復旧。成功しても、ログインはしない(サーバーが古いトークンを失効させるため)。 */
  recover(
    name: string,
    recoveryCode: string,
    newPassword: string,
  ): Promise<Outcome<{ recoveryCode: string }>> {
    return this.#guard(async () => {
      const trimmed = name.trim();
      const code = recoveryCode.trim();
      if (trimmed === "") return { ok: false, message: accountTexts.nameRequired };
      if (code === "") return { ok: false, message: accountTexts.recoveryCodeRequired };
      const p = len(newPassword);
      if (p < PASSWORD_MIN || p > PASSWORD_MAX)
        return { ok: false, message: accountTexts.invalidPassword };
      const r = await this.#client.recover(trimmed, code, newPassword);
      if (!r.ok) return { ok: false, message: failureMessage(r, "recover") };
      this.#user = null;
      return { ok: true, recoveryCode: r.data.recoveryCode };
    });
  }
}
