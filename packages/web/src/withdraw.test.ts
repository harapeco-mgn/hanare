import { describe, expect, it, vi } from "vitest";
import { Account } from "./account";
import { accountTexts, allAccountTexts, withdrawBusyMessage } from "./accountTexts";
import { createApiClient, sha256Hex, type FetchLike } from "./api";
import { allPolicyTexts, policySections, policyTexts } from "./policy";
import { RankedSource } from "./ranked";
import { clearsPasswordAfter, WithdrawFlow } from "./withdraw";

interface Call {
  url: string;
  method: string;
  body: string | undefined;
  headers: Record<string, string>;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

/** DELETE /me の応答を順に返す偽の通信。ログインは成功する。 */
async function setup(deletes: Array<() => Response>) {
  const calls: Call[] = [];
  let i = 0;
  const f: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: String(init.method),
      body: init.body as string | undefined,
      headers: init.headers as Record<string, string>,
    });
    if (url === "/api/login") return json(200, { user_id: "u1", display_name: "たろう" });
    if (url === "/api/me" && init.method === "DELETE") {
      const next = deletes[Math.min(i++, deletes.length - 1)];
      if (!next) throw new TypeError("offline");
      return next();
    }
    throw new TypeError("offline");
  };
  const account = new Account(createApiClient(f));
  await account.login("たろう", "password1");
  calls.length = 0;
  const flow = new WithdrawFlow(account);
  return { account, flow, calls };
}

const noContent = () => new Response(null, { status: 204 });
const deletesOf = (calls: Call[]) => calls.filter((c) => c.method === "DELETE");

describe("退会の手順(確認を 1 回挟む)", () => {
  it("確認に進むまでは API を呼ばない。確認のあとで 1 回だけ呼ぶ", async () => {
    const { flow, calls, account } = await setup([noContent]);
    expect(flow.start()).toBe(true);
    expect(flow.toConfirm("password1")).toEqual({ ok: true });
    expect(calls).toHaveLength(0);
    expect(account.user).not.toBeNull();
    expect(await flow.submit("password1")).toEqual({ ok: true });
    expect(deletesOf(calls)).toHaveLength(1);
  });

  it("確認を飛ばして送ることはできない(API を呼ばない)", async () => {
    const { flow, calls } = await setup([noContent]);
    flow.start();
    const r = await flow.submit("password1");
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("パスワードが空なら確認へ進めない。ログインしていなければ始められない", async () => {
    const { flow, account } = await setup([noContent]);
    flow.start();
    expect(flow.toConfirm("").ok).toBe(false);
    expect(flow.stage).toBe("input");
    account.expire();
    expect(flow.start()).toBe(false);
  });

  it("やめる(戻る)と入力に戻り、そこから送れない", async () => {
    const { flow, calls } = await setup([noContent]);
    flow.start();
    flow.toConfirm("password1");
    flow.back();
    expect(flow.stage).toBe("input");
    expect((await flow.submit("password1")).ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("送る本文は {password} だけで、その本文の SHA-256 を付ける", async () => {
    const { flow, calls } = await setup([noContent]);
    flow.start();
    flow.toConfirm("pw-秘密-1");
    await flow.submit("pw-秘密-1");
    const call = deletesOf(calls)[0];
    expect(call?.url).toBe("/api/me");
    expect(call?.body).toBe(JSON.stringify({ password: "pw-秘密-1" }));
    expect(call?.headers["x-amz-content-sha256"]).toBe(await sha256Hex(call?.body ?? ""));
  });
});

describe("退会の結果", () => {
  it("成功したらログイン状態が外れ、手順も終わる", async () => {
    const { flow, account } = await setup([noContent]);
    flow.start();
    flow.toConfirm("password1");
    await flow.submit("password1");
    expect(account.user).toBeNull();
    expect(flow.stage).toBe("idle");
  });

  it("成功する前(通信中)は、ログイン状態を外さない。通信中の二重送信は 2 回目を送らない", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const calls: string[] = [];
    const f: FetchLike = async (url, init) => {
      calls.push(`${init.method} ${url}`);
      if (url === "/api/login") return json(200, { user_id: "u1", display_name: "たろう" });
      await gate;
      return noContent();
    };
    const account = new Account(createApiClient(f));
    await account.login("たろう", "password1");
    const first = account.withdraw("password1");
    await Promise.resolve();
    expect(account.busy).toBe(true);
    expect(account.user).not.toBeNull();
    const second = await account.withdraw("password1");
    expect(second.ok).toBe(false);
    open();
    expect((await first).ok).toBe(true);
    expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1);
    expect(account.user).toBeNull();
  });

  it("401(パスワード違い)は 1 種類の文言で、ログインは残り、入力に戻る", async () => {
    const { flow, account } = await setup([() => json(401, { error: "invalid_credentials" })]);
    flow.start();
    flow.toConfirm("wrong-pass");
    const r = await flow.submit("wrong-pass");
    expect(r).toEqual({ ok: false, message: accountTexts.wrongWithdraw, next: "input" });
    expect(account.user).not.toBeNull();
    expect(flow.stage).toBe("input");
  });

  it("401 unauthorized(ログインが切れている)は、ログイン状態を外してログインへ戻す", async () => {
    const { flow, account } = await setup([() => json(401, { error: "unauthorized" })]);
    flow.start();
    flow.toConfirm("password1");
    const r = await flow.submit("password1");
    expect(r).toEqual({ ok: false, message: accountTexts.withdrawLoggedOut, next: "login" });
    expect(account.user).toBeNull();
  });

  it("503 busy は途中。ログインは残り、確認に留まり、自動では再送しない。利用者の再送で続きから終わる", async () => {
    vi.useFakeTimers();
    try {
      const { flow, account, calls } = await setup([
        () => json(503, { error: "busy" }, { "retry-after": "5" }),
        noContent,
      ]);
      flow.start();
      flow.toConfirm("password1");
      const r = await flow.submit("password1");
      expect(r).toEqual({ ok: false, message: withdrawBusyMessage(5), next: "confirm" });
      expect(account.user).not.toBeNull();
      expect(flow.stage).toBe("confirm");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(deletesOf(calls)).toHaveLength(1);
      expect((await flow.submit("password1")).ok).toBe(true);
      expect(deletesOf(calls)).toHaveLength(2);
      expect(deletesOf(calls)[0]?.body).toBe(deletesOf(calls)[1]?.body);
      expect(account.user).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("通信できない・サーバーの失敗でも、ログインは残して確認に留まる", async () => {
    const { flow, account } = await setup([() => json(500, { error: "internal" })]);
    flow.start();
    flow.toConfirm("password1");
    expect(await flow.submit("password1")).toEqual({
      ok: false,
      message: accountTexts.server,
      next: "confirm",
    });
    expect(account.user).not.toBeNull();
    const offline = await setup([]);
    offline.flow.start();
    offline.flow.toConfirm("password1");
    expect(await offline.flow.submit("password1")).toEqual({
      ok: false,
      message: accountTexts.network,
      next: "confirm",
    });
  });

  it("503 の文言は、待つ秒数と、同じ操作で続きから終わることを伝える(「すべて即座に」とは言わない)", () => {
    expect(withdrawBusyMessage(5)).toContain("5秒");
    expect(withdrawBusyMessage(null)).toContain("少し");
    expect(withdrawBusyMessage(5)).toContain("続きから");
    expect(withdrawBusyMessage(0)).toContain("1秒");
  });

  it("console には何も出さず、パスワードを文言に含めない", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      for (const reply of [noContent, () => json(401, {}), () => json(503, {})]) {
        const { flow } = await setup([reply]);
        flow.start();
        flow.toConfirm("secret-pass-9");
        const r = await flow.submit("secret-pass-9");
        if (!r.ok) expect(r.message).not.toContain("secret-pass-9");
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("退会後のランキング", () => {
  it("退会でログイン状態が外れると、取っておいた種も捨てられる(取得は呼ばれない)", async () => {
    const { account } = await setup([noContent]);
    const f: FetchLike = async () => json(201, { session_id: "s1", seed: 5 });
    const source = new RankedSource(
      createApiClient(f),
      () => account.user?.userId ?? null,
      () => 1_000,
      () => 777,
    );
    await source.prefetch();
    await account.withdraw("password1");
    source.drop();
    expect(source.take()).toBe(777);
    expect(source.sendable).toBe(false);
  });
});

describe("プライバシーポリシーの文言", () => {
  const section = (heading: string) =>
    policySections()
      .find((s) => s.heading === heading)
      ?.items.join("\n") ?? "";

  it("集める 4 項目が書かれている", () => {
    const text = section(policyTexts.collectHeading);
    expect(policyTexts.collect).toHaveLength(4);
    for (const word of ["名前", "パスワードのハッシュ", "記録", "復旧コードのハッシュ"]) {
      expect(text).toContain(word);
    }
  });

  it("集めないもの(メールアドレスなどの個人情報)が書かれている", () => {
    const text = section(policyTexts.notCollectHeading);
    expect(text).toContain("メールアドレス");
    expect(text).toContain("個人情報");
  });

  it("ランキングに出るのは名前と点数だけ、退会は「ほぼ即時」で戻せない、と書かれている", () => {
    expect(section(policyTexts.keepHeading)).toContain("名前と点数だけ");
    const w = section(policyTexts.withdrawHeading);
    expect(w).toContain("ほぼ即時");
    expect(w).toContain("戻せません");
    expect(w).not.toContain("すべて即座");
  });

  it("問い合わせ先(メール・URL・電話)を書かない。避ける言葉が無い", () => {
    for (const text of [...allPolicyTexts(), ...allAccountTexts()]) {
      expect(text, text).not.toMatch(/@|https?:|\d{2,4}-\d{2,4}-\d{3,4}/);
      for (const word of ["隣", "水", "しずく"]) expect(text, text).not.toContain(word);
    }
    expect(allPolicyTexts().join("\n")).not.toContain("問い合わせ");
  });

  it("ログ・一時情報・キャッシュ・クッキーの寿命が実態どおりに書かれている", () => {
    const keep = section(policyTexts.keepHeading);
    expect(keep).toContain("最長 7 日");
    expect(keep).toContain("接続元の情報が含まれることがあります");
    expect(keep).not.toContain("残していません");
    expect(keep).toContain("ログアウトか退会で失効");
    const w = section(policyTexts.withdrawHeading);
    expect(w).toContain("24 時間ほど");
    expect(w).toContain("最大 1 分ほど");
    expect(w).toContain("最長 7 日は消えません");
  });
});

describe("退会の細かい分岐", () => {
  it("空のパスワードを直接渡すと、通信せずに入力へ戻す", async () => {
    const { account, calls } = await setup([noContent]);
    expect(await account.withdraw("")).toEqual({
      ok: false,
      message: accountTexts.passwordRequired,
      next: "input",
    });
    expect(calls).toHaveLength(0);
    expect(account.user).not.toBeNull();
  });

  it("400 は入力へ戻す(再送しても同じ失敗になるため)。ログインは外さない", async () => {
    const { account } = await setup([() => json(400, { error: "invalid_body" })]);
    const r = await account.withdraw("password1");
    expect(r).toEqual({ ok: false, message: accountTexts.invalidInput, next: "input" });
    expect(account.user).not.toBeNull();
  });

  it("Retry-After の不正値は「少し」、巨大値は 60 秒で丸める", () => {
    expect(withdrawBusyMessage(Number.NaN)).toContain("少し");
    expect(withdrawBusyMessage(Number.POSITIVE_INFINITY)).toContain("少し");
    expect(withdrawBusyMessage(-3)).toContain("1秒ほど");
    expect(withdrawBusyMessage(999999)).toContain("60秒ほど");
    expect(withdrawBusyMessage(999999)).not.toContain("999999");
    expect(withdrawBusyMessage(60)).toContain("60秒ほど");
    expect(withdrawBusyMessage(2.9)).toContain("2秒ほど");
  });

  it("429 でも 503 でも通じる文言で、「まだ消している途中」と言い切らない", () => {
    expect(withdrawBusyMessage(5)).not.toContain("まだ消している途中");
  });

  it("パスワード欄を空にするのは、入力し直し・ログインし直しのときだけ(再送のときは残す)", () => {
    expect(clearsPasswordAfter("input")).toBe(true);
    expect(clearsPasswordAfter("login")).toBe(true);
    expect(clearsPasswordAfter("confirm")).toBe(false);
  });
});
