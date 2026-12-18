import { describe, expect, it, vi } from "vitest";
import { Account, registerProblem } from "./account";
import { accountTexts, allAccountTexts, failureMessage } from "./accountTexts";
import { createApiClient, type FetchLike } from "./api";

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

function make(routes: Record<string, () => Response>): { account: Account; paths: string[] } {
  const paths: string[] = [];
  const f: FetchLike = async (url) => {
    paths.push(url);
    const route = routes[url];
    if (!route) throw new TypeError("offline");
    return route();
  };
  return { account: new Account(createApiClient(f)), paths };
}

const loginOk = () => json(200, { user_id: "u1", display_name: "たろう" });

describe("入力の検査", () => {
  it("名前は 1〜12 文字(コードポイント)、パスワードは 8〜128 文字", () => {
    expect(registerProblem("", "password1")).toBe(accountTexts.invalidName);
    expect(registerProblem("   ", "password1")).toBe(accountTexts.invalidName);
    expect(registerProblem("あ".repeat(13), "password1")).toBe(accountTexts.invalidName);
    expect(registerProblem("😀".repeat(12), "password1")).toBeNull();
    expect(registerProblem("たろう", "1234567")).toBe(accountTexts.invalidPassword);
    expect(registerProblem("たろう", "12345678")).toBeNull();
    expect(registerProblem("たろう", "a".repeat(128))).toBeNull();
    expect(registerProblem("たろう", "a".repeat(129))).toBe(accountTexts.invalidPassword);
  });
});

describe("登録", () => {
  it("成功したら復旧コードを返し、そのままログインする", async () => {
    const { account } = make({
      "/api/users": () =>
        json(201, { user_id: "u1", display_name: "たろう", recovery_code: "AAAA" }),
      "/api/login": loginOk,
    });
    expect(await account.register(" たろう ", "password1")).toEqual({
      ok: true,
      recoveryCode: "AAAA",
      loggedIn: true,
    });
    expect(account.user).toEqual({ userId: "u1", displayName: "たろう" });
  });

  it("ログインだけ失敗しても、復旧コードは返す", async () => {
    const { account } = make({
      "/api/users": () =>
        json(201, { user_id: "u1", display_name: "たろう", recovery_code: "AAAA" }),
      "/api/login": () => json(500, { error: "internal" }),
    });
    expect(await account.register("たろう", "password1")).toEqual({
      ok: true,
      recoveryCode: "AAAA",
      loggedIn: false,
    });
    expect(account.user).toBeNull();
  });

  it("入力が規則外なら送らない。重複は 409 の文言", async () => {
    const { account, paths } = make({ "/api/users": () => json(409, { error: "name_taken" }) });
    expect(await account.register("", "password1")).toEqual({
      ok: false,
      message: accountTexts.invalidName,
    });
    expect(paths).toEqual([]);
    expect(await account.register("たろう", "password1")).toEqual({
      ok: false,
      message: accountTexts.nameTaken,
    });
  });
});

describe("ログイン・ログアウト", () => {
  it("ログインの成功で名前を持ち、ログアウトで消す", async () => {
    const { account } = make({
      "/api/login": loginOk,
      "/api/logout": () => new Response(null, { status: 204 }),
    });
    expect(await account.login("たろう", "password1")).toMatchObject({ ok: true });
    expect(account.user?.displayName).toBe("たろう");
    expect(await account.logout()).toEqual({ ok: true });
    expect(account.user).toBeNull();
  });

  it("401 は、名前の有無・ロックを区別しない 1 つの文言", async () => {
    const { account } = make({ "/api/login": () => json(401, { error: "invalid_credentials" }) });
    const r = await account.login("たろう", "wrongpass");
    expect(r).toEqual({ ok: false, message: accountTexts.wrongLogin });
    expect(accountTexts.wrongLogin).toContain("名前かパスワードが違います");
    expect(account.user).toBeNull();
  });

  it("空の入力は送らない。通信できなければ network の文言", async () => {
    const { account, paths } = make({});
    expect(await account.login("", "x")).toMatchObject({ message: accountTexts.nameRequired });
    expect(await account.login("a", "")).toMatchObject({ message: accountTexts.passwordRequired });
    expect(paths).toEqual([]);
    expect(await account.login("a", "b")).toEqual({ ok: false, message: accountTexts.network });
  });

  it("ログアウトが通らなければ、ログイン中のまま", async () => {
    const { account } = make({ "/api/login": loginOk });
    await account.login("たろう", "password1");
    expect(await account.logout()).toEqual({ ok: false, message: accountTexts.network });
    expect(account.user).not.toBeNull();
  });

  it("通信中の二重送信は、2 回目を送らない", async () => {
    let release: (r: Response) => void = () => {};
    let count = 0;
    const account = new Account(
      createApiClient(
        () =>
          new Promise<Response>((resolve) => {
            count++;
            release = resolve;
          }),
      ),
    );
    const first = account.login("たろう", "password1");
    expect(account.busy).toBe(true);
    expect(await account.login("たろう", "password1")).toEqual({
      ok: false,
      message: accountTexts.sending,
    });
    await vi.waitFor(() => expect(count).toBe(1));
    release(loginOk());
    expect(await first).toMatchObject({ ok: true });
    expect(count).toBe(1);
    expect(account.busy).toBe(false);
  });
});

describe("復旧", () => {
  it("成功したら新しい復旧コードを返す。ログインはしない", async () => {
    const { account } = make({
      "/api/password/recover": () => json(200, { recovery_code: "NEW1" }),
    });
    expect(await account.recover("たろう", " AAAA ", "newpassword1")).toEqual({
      ok: true,
      recoveryCode: "NEW1",
    });
    expect(account.user).toBeNull();
  });

  it("入力が足りなければ送らない。401 は専用の 1 つの文言", async () => {
    const { account, paths } = make({
      "/api/password/recover": () => json(401, { error: "invalid_credentials" }),
    });
    expect(await account.recover("", "A", "newpassword1")).toMatchObject({
      message: accountTexts.nameRequired,
    });
    expect(await account.recover("a", " ", "newpassword1")).toMatchObject({
      message: accountTexts.recoveryCodeRequired,
    });
    expect(await account.recover("a", "A", "short")).toMatchObject({
      message: accountTexts.invalidPassword,
    });
    expect(paths).toEqual([]);
    expect(await account.recover("a", "A", "newpassword1")).toEqual({
      ok: false,
      message: accountTexts.wrongRecover,
    });
  });
});

describe("文言", () => {
  it("復旧コードの表示は、なくすと戻せないことを伝える", () => {
    expect(accountTexts.codeWarning).toBe("控えてください。なくすと戻せません");
  });

  it("失敗の種類ごとの文言", () => {
    const f = (kind: Parameters<typeof failureMessage>[0]["kind"], code: string | null = null) =>
      ({ ok: false, kind, code, retryAfterSec: null }) as const;
    expect(failureMessage(f("invalid_input", "invalid_name"), "register")).toBe(
      accountTexts.invalidName,
    );
    expect(failureMessage(f("invalid_input", "name_not_allowed"), "register")).toBe(
      accountTexts.nameNotAllowed,
    );
    expect(failureMessage(f("invalid_input", "invalid_password"), "register")).toBe(
      accountTexts.invalidPassword,
    );
    expect(failureMessage(f("invalid_input", "invalid_body"), "login")).toBe(
      accountTexts.invalidInput,
    );
    expect(failureMessage(f("busy"), "login")).toBe(accountTexts.busy);
    expect(failureMessage(f("server"), "login")).toBe(accountTexts.server);
  });

  it("全文字列に、避ける言葉が無く、パスワードの値を含まない", () => {
    for (const text of allAccountTexts()) {
      for (const word of ["隣", "水", "しずく"]) expect(text, text).not.toContain(word);
    }
  });

  it("console には何も出さない", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const { account } = make({
      "/api/login": () => json(401, { error: "invalid_credentials" }),
      "/api/users": () => json(500, {}),
      "/api/password/recover": () => json(200, { recovery_code: "NEW1" }),
    });
    await account.login("a", "secretpass1");
    await account.register("a", "secretpass1");
    await account.recover("a", "CODE", "secretpass1");
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("ログインの失効", () => {
  it("expire でログイン状態だけ外れる", async () => {
    const { account } = make({ "/api/login": loginOk });
    await account.login("たろう", "password1");
    expect(account.user).not.toBeNull();
    account.expire();
    expect(account.user).toBeNull();
  });
});
