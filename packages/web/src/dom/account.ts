import { Account } from "../account";
import { canClose, trapTarget } from "../accountOverlay";
import { accountTexts } from "../accountTexts";
import { policySections, policyTexts } from "../policy";
import { clearsPasswordAfter, WithdrawFlow } from "../withdraw";

// アカウント画面の DOM への配線だけ。判断は Account に任せる。
// 文字は textContent だけで入れる。パスワードと復旧コードは、入力欄と一時の表示にしか置かない
// (console にも localStorage などにも書かない)。ログイン状態はメモリだけで持つ。
type View = "login" | "register" | "recover" | "code" | "user" | "policy" | "withdraw" | "confirm";

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`要素がありません: ${id}`);
  return found as T;
}

/**
 * `account` は main が作って渡す(結果の送信も同じログイン状態を見る)。
 * ログイン状態が変わるたびに `onChange` を呼ぶ。返す `refresh` は、外から状態を変えたとき(ログインが切れていたとき)に表示を直す。
 */
export function initAccount(
  account: Account,
  onChange: () => void = () => {},
): { refresh(): void } {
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
  const flow = new WithdrawFlow(account);
  // 方針の本文は、文面の定義から作る(textContent だけで入れる)。
  const policyBody = el("policy-body");
  for (const section of policySections()) {
    const h = document.createElement("h3");
    h.textContent = section.heading;
    const ul = document.createElement("ul");
    for (const item of section.items) {
      const li = document.createElement("li");
      li.textContent = item;
      ul.append(li);
    }
    policyBody.append(h, ul);
  }
  const closeButton = el<HTMLButtonElement>("account-close");
  let opener: HTMLElement | null = null;
  let current: View = "login";
  // 方針から「戻る」で戻る先。
  let policyFrom: View = "login";

  function say(text: string): void {
    message.textContent = text;
  }

  function show(view: View): void {
    say("");
    current = view;
    for (const v of views) v.hidden = v.dataset["view"] !== view;
    const user = account.user;
    const titles: Record<View, string> = {
      login: accountTexts.loginTitle,
      register: accountTexts.registerTitle,
      recover: accountTexts.recoverTitle,
      code: accountTexts.codeTitle,
      user: accountTexts.userTitle(user?.displayName ?? ""),
      policy: policyTexts.title,
      withdraw: accountTexts.withdrawTitle,
      confirm: accountTexts.confirmTitle,
    };
    heading.textContent = titles[view];
    closeButton.hidden = view === "code";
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
    onChange();
  }

  /** 通信中は閉じるボタンを押せなくする。 */
  function syncClose(): void {
    closeButton.disabled = account.busy;
  }

  function open(): void {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlay.hidden = false;
    show(account.user === null ? "login" : "user");
  }

  /** 利用者の操作(閉じるボタン・Esc)で閉じる。通信中と復旧コードの表示中は無視する。 */
  function requestClose(): void {
    if (canClose({ busy: account.busy, view: current })) close();
  }

  function close(): void {
    // 入力欄と復旧コードの表示を空にしてから閉じる。
    for (const f of forms) f.reset();
    flow.reset();
    codeValue.textContent = "";
    say("");
    overlay.hidden = true;
    opener?.focus();
  }

  function showCode(code: string, note: string): void {
    // 防御: 覆いが閉じていても、コードは再表示できないので、開き直して必ず見せる。
    if (overlay.hidden) {
      opener = null;
      overlay.hidden = false;
    }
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
    const pending = run();
    syncClose();
    try {
      return await pending;
    } finally {
      for (const b of buttons) b.disabled = false;
      syncClose();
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
    const pending = account.logout();
    syncClose();
    const r = await pending;
    button.disabled = false;
    syncClose();
    if (!r.ok) return say(r.message);
    syncOpeners();
    close();
  });

  el<HTMLFormElement>("view-withdraw").addEventListener("submit", (e) => {
    e.preventDefault();
    // 確認に進むだけ。ここでは通信しない。
    const r = flow.toConfirm(input("withdraw-password"));
    if (!r.ok) return say(r.message);
    show("confirm");
  });

  el<HTMLFormElement>("view-confirm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const r = await submit(form, () => flow.submit(input("withdraw-password")));
    if (r.ok) {
      syncOpeners();
      close();
      return;
    }
    if (clearsPasswordAfter(r.next)) el<HTMLFormElement>("view-withdraw").reset();
    if (r.next === "login") {
      syncOpeners();
      show("login");
    } else {
      show(r.next === "input" ? "withdraw" : "confirm");
    }
    say(r.message);
  });
  el("withdraw-cancel").addEventListener("click", () => {
    flow.reset();
    el<HTMLFormElement>("view-withdraw").reset();
    show("user");
  });
  el("confirm-cancel").addEventListener("click", () => {
    flow.back();
    show("withdraw");
  });
  el("policy-back").addEventListener("click", () => show(policyFrom));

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
    b.addEventListener("click", () => {
      const go = b.dataset["go"] as View;
      if (go === "policy") policyFrom = current;
      if (go === "withdraw" && !flow.start()) return;
      show(go);
    });
  }
  closeButton.addEventListener("click", requestClose);
  // 覆いの外にフォーカスが出ても効くよう、キーは document で受ける。
  document.addEventListener("keydown", (e) => {
    if (overlay.hidden) return;
    if (e.key === "Escape") {
      requestClose();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = [
      ...overlay.querySelectorAll<HTMLElement>("input, button, a[href], [tabindex]"),
    ].filter((n) => !n.closest("[hidden]") && !(n instanceof HTMLButtonElement && n.disabled));
    const target = trapTarget(
      focusable.indexOf(document.activeElement as HTMLElement),
      focusable.length,
      e.shiftKey,
    );
    if (target !== null) {
      e.preventDefault();
      focusable[target]?.focus();
    }
  });
  for (const b of openers) b.addEventListener("click", open);
  syncOpeners();
  return { refresh: syncOpeners };
}
