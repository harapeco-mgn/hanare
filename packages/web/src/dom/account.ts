import { Account } from "../account";
import { accountTexts } from "../accountTexts";
import { createApiClient } from "../api";
import { browserFetch } from "./http";

// アカウント画面の DOM への配線だけ。判断は Account に任せる。
// 文字は textContent だけで入れる。パスワードと復旧コードは、入力欄と一時の表示にしか置かない
// (console にも localStorage などにも書かない)。ログイン状態はメモリだけで持つ。
type View = "login" | "register" | "recover" | "code" | "user";

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`要素がありません: ${id}`);
  return found as T;
}

export function initAccount(): void {
  const account = new Account(createApiClient(browserFetch));
  const overlay = el("account");
  const heading = el("account-heading");
  const message = el("account-message");
  const codeValue = el("code-value");
  const codeNote = el("code-note");
  const views = [...overlay.querySelectorAll<HTMLElement>("[data-view]")];
  const forms = views.filter((v): v is HTMLFormElement => v instanceof HTMLFormElement);
  const openers = [...document.querySelectorAll<HTMLButtonElement>(".account-open")];
  const t: Record<string, unknown> = accountTexts;
  for (const node of overlay.querySelectorAll<HTMLElement>("[data-text]")) {
    const value = t[node.dataset["text"] ?? ""];
    if (typeof value === "string") node.textContent = value;
  }
  let opener: HTMLElement | null = null;

  function say(text: string): void {
    message.textContent = text;
  }

  function show(view: View): void {
    say("");
    for (const v of views) v.hidden = v.dataset["view"] !== view;
    const user = account.user;
    heading.textContent =
      view === "login"
        ? accountTexts.loginTitle
        : view === "register"
          ? accountTexts.registerTitle
          : view === "recover"
            ? accountTexts.recoverTitle
            : view === "code"
              ? accountTexts.codeTitle
              : accountTexts.userTitle(user?.displayName ?? "");
    el("account-close").hidden = view === "code";
    const first = overlay.querySelector<HTMLElement>(
      `[data-view="${view}"] input, [data-view="${view}"] button`,
    );
    first?.focus();
  }

  function syncOpeners(): void {
    const user = account.user;
    for (const b of openers) {
      b.textContent =
        user === null ? accountTexts.open : accountTexts.openLoggedIn(user.displayName);
    }
  }

  function open(): void {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlay.hidden = false;
    show(account.user === null ? "login" : "user");
  }

  function close(): void {
    // 入力欄と復旧コードの表示を空にしてから閉じる。
    for (const f of forms) f.reset();
    codeValue.textContent = "";
    say("");
    overlay.hidden = true;
    opener?.focus();
  }

  function showCode(code: string, note: string): void {
    codeValue.textContent = code;
    codeNote.textContent = note;
    show("code");
  }

  /** 送信ボタンを通信中だけ止める(二重送信は Account も断る)。 */
  async function submit<T extends { ok: boolean }>(
    form: HTMLFormElement,
    run: () => Promise<T>,
  ): Promise<T> {
    const buttons = [...form.querySelectorAll<HTMLButtonElement>("button")];
    for (const b of buttons) b.disabled = true;
    say(accountTexts.sending);
    try {
      return await run();
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  }

  const input = (id: string): string => el<HTMLInputElement>(id).value;

  el<HTMLFormElement>("view-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const r = await submit(form, () => account.login(input("login-name"), input("login-password")));
    if (!r.ok) return say(r.message);
    form.reset();
    syncOpeners();
    close();
  });

  el<HTMLFormElement>("view-register").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const r = await submit(form, () =>
      account.register(input("register-name"), input("register-password")),
    );
    if (!r.ok) return say(r.message);
    form.reset();
    syncOpeners();
    showCode(r.recoveryCode, accountTexts.codeNote);
    if (!r.loggedIn) say(accountTexts.registeredLoginFailed);
  });

  el<HTMLFormElement>("view-recover").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const r = await submit(form, () =>
      account.recover(input("recover-name"), input("recover-code"), input("recover-password")),
    );
    if (!r.ok) return say(r.message);
    form.reset();
    syncOpeners();
    showCode(r.recoveryCode, accountTexts.codeNoteRecovered);
    say(accountTexts.recovered);
  });

  el("logout").addEventListener("click", async () => {
    const button = el<HTMLButtonElement>("logout");
    button.disabled = true;
    const r = await account.logout();
    button.disabled = false;
    if (!r.ok) return say(r.message);
    syncOpeners();
    close();
  });

  el("code-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(codeValue.textContent ?? "");
      say(accountTexts.copied);
    } catch {
      say(accountTexts.copyFailed);
    }
  });
  el("code-done").addEventListener("click", () => {
    codeValue.textContent = "";
    if (account.user !== null) close();
    else show("login");
  });
  for (const b of overlay.querySelectorAll<HTMLElement>("[data-go]")) {
    b.addEventListener("click", () => show(b.dataset["go"] as View));
  }
  el("account-close").addEventListener("click", close);
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !el("account-close").hidden) close();
  });
  for (const b of openers) b.addEventListener("click", open);
  syncOpeners();
}
