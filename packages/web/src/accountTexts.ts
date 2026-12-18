import type { Failure } from "./api";

/** アカウントの画面に出す文字列は、ここだけに置く。 */
export const accountTexts = {
  open: "ログイン",
  openLoggedIn: (name: string): string => `${name} さん`,
  loginTitle: "ログイン",
  registerTitle: "登録",
  recoverTitle: "パスワードを戻す",
  userTitle: (name: string): string => `${name} さん`,
  userNote: "ログインしています",
  nameLabel: "名前",
  passwordLabel: "パスワード",
  newPasswordLabel: "新しいパスワード",
  recoveryCodeLabel: "復旧コード",
  nameHint: "1〜12文字",
  passwordHint: "8〜128文字",
  loginSubmit: "ログイン",
  registerSubmit: "登録する",
  recoverSubmit: "パスワードを変える",
  logoutSubmit: "ログアウト",
  toRegister: "はじめての方は登録",
  toLogin: "ログインへ",
  toRecover: "パスワードを忘れたとき",
  close: "閉じる",
  codeTitle: "復旧コード",
  codeWarning: "控えてください。なくすと戻せません",
  codeNote:
    "パスワードを忘れたとき、このコードだけが頼りです。この画面を閉じると、もう見られません。",
  codeNoteRecovered: "新しい復旧コードです。前のコードは使えなくなりました。",
  copy: "コピー",
  copied: "コピーしました",
  copyFailed: "コピーできませんでした。手で控えてください",
  codeDone: "控えました",
  registeredLoginFailed: "登録できました。ログインは、あらためてお試しください",
  recovered: "パスワードを変えました。新しいパスワードでログインしてください",
  sending: "送っています",
  nameRequired: "名前を入れてください",
  passwordRequired: "パスワードを入れてください",
  recoveryCodeRequired: "復旧コードを入れてください",
  invalidName: "名前は1〜12文字で入力してください",
  nameNotAllowed: "その名前は使えません",
  invalidPassword: "パスワードは8〜128文字で入力してください",
  nameTaken: "その名前はすでに使われています",
  invalidInput: "入力を確かめてください",
  wrongLogin:
    "名前かパスワードが違います。続けて間違えたときは、しばらくしてからやり直してください",
  wrongRecover:
    "名前か復旧コードが違います。続けて間違えたときは、しばらくしてからやり直してください",
  busy: "少し待ってからもう一度お試しください",
  network: "つながりませんでした。通信を確かめて、もう一度お試しください",
  server: "うまくいきませんでした。少し待ってからもう一度お試しください",
};

export type FailureContext = "login" | "register" | "recover" | "logout";

/** 失敗を画面の文言にする。401 は名前の有無やロックを判別させない 1 種類だけ。 */
export function failureMessage(f: Failure, context: FailureContext): string {
  const t = accountTexts;
  switch (f.kind) {
    case "invalid_credentials":
      return context === "recover" ? t.wrongRecover : t.wrongLogin;
    case "conflict":
      return t.nameTaken;
    case "invalid_input":
      if (f.code === "invalid_name") return t.invalidName;
      if (f.code === "name_not_allowed") return t.nameNotAllowed;
      if (f.code === "invalid_password") return t.invalidPassword;
      return t.invalidInput;
    case "busy":
      return t.busy;
    case "network":
      return t.network;
    case "server":
      return t.server;
  }
}

/** テストが全文字列を集めるための一覧。 */
export function allAccountTexts(): string[] {
  const out: string[] = [];
  for (const value of Object.values(accountTexts)) {
    out.push(typeof value === "string" ? value : value("たろう"));
  }
  return out;
}
