import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { verifyRecord, type Op } from "@hanare/rules";
import { createApiClient, sha256Hex, type FetchLike } from "./api";
import { Game } from "./progress";
import {
  PREFETCH_STALE_MS,
  RankedSource,
  TICKET_MAX_AGE_MS,
  loginExpired,
  submitNote,
} from "./ranked";
import { texts } from "./texts";

interface Call {
  url: string;
  method: string;
  body: string | undefined;
  headers: Record<string, string>;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

/** 応答を差し替えられる偽の通信。`gate` を入れると、その Promise が解けるまで応答しない。 */
function setup(opts: {
  user?: string | null;
  sessions?: () => Response;
  result?: () => Response;
  gate?: Promise<void>;
  local?: number;
}) {
  const calls: Call[] = [];
  const state = { user: opts.user === undefined ? "u1" : opts.user, now: 1_000 };
  let n = 0;
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: String(init.method),
      body: init.body as string | undefined,
      headers: init.headers as Record<string, string>,
    });
    if (opts.gate) await opts.gate;
    if (url === "/api/sessions") {
      n++;
      return (opts.sessions ?? (() => json(201, { session_id: `s${n}`, seed: 1000 + n })))();
    }
    if (url.endsWith("/result"))
      return (opts.result ?? (() => json(200, { score: 0, turns: 0 })))();
    throw new TypeError("offline");
  };
  const source = new RankedSource(
    createApiClient(fetchFn),
    () => state.user,
    () => state.now,
    () => opts.local ?? 777,
  );
  return { source, calls, state };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

describe("種の受け取り(開始を待たせない)", () => {
  it("先に取れていれば、その種で遊び、すぐ次の分を取りにいく", async () => {
    const { source, calls } = setup({});
    await source.prefetch();
    expect(source.sendable).toBe(false);
    expect(source.take()).toBe(1001);
    expect(source.sendable).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(["/api/sessions", "/api/sessions"]);
    await flush();
    expect(source.take()).toBe(1002);
  });

  it("取得が遅れているときは待たず、画面側の種で遊ぶ(送らない)。遅れて届いた種は次の回に使う", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const { source, calls } = setup({ gate });
    const pending = source.prefetch();
    // 応答が来ていなくても、take は同期で値を返す
    expect(source.take()).toBe(777);
    expect(calls.filter((c) => c.url === "/api/sessions")).toHaveLength(1);
    open();
    await pending;
    await flush();
    // 遊び中の回の種は変わらず、送信もされない
    expect(await source.finish(endedState(), [])).toEqual({ kind: "skipped" });
    expect(source.take()).toBe(1001);
  });

  it("未ログインでは取得せず、画面側の種で遊ぶ", async () => {
    const { source, calls } = setup({ user: null });
    await source.prefetch();
    expect(source.take()).toBe(777);
    expect(calls).toHaveLength(0);
  });

  it("取得の失敗(通信・500・形の違い)は、画面側の種で遊ぶだけ", async () => {
    for (const sessions of [
      () => json(500, { error: "internal" }),
      () => json(201, { session_id: "x", seed: -1 }),
      () => json(201, { session_id: "x", seed: 1.5 }),
      () => json(201, { session_id: "", seed: 1 }),
      () => json(201, { seed: 1 }),
      () => json(201, null),
    ]) {
      const { source } = setup({ sessions });
      await source.prefetch();
      expect(source.take()).toBe(777);
    }
  });

  it("古くなった種は使わない", async () => {
    const { source, state } = setup({});
    await source.prefetch();
    state.now += TICKET_MAX_AGE_MS;
    expect(source.take()).toBe(777);
  });

  it("壁時計が逆行して経過が負になった種は、古いものとして使わない", async () => {
    const { source, state } = setup({});
    await source.prefetch();
    state.now -= 1;
    expect(source.take()).toBe(777);
  });

  it("壁時計が逆行しても、固まった取得は取り直せる", () => {
    const gate = new Promise<void>(() => {});
    const { source, calls, state } = setup({ gate });
    void source.prefetch();
    state.now -= 1;
    void source.prefetch();
    expect(calls).toHaveLength(2);
  });

  it("ログイン切れの判定は、失敗の理由が invalid_credentials のときだけ", () => {
    expect(loginExpired({ kind: "failed", reason: "invalid_credentials" })).toBe(true);
    expect(loginExpired({ kind: "failed", reason: "network" })).toBe(false);
    expect(loginExpired({ kind: "sent" })).toBe(false);
    expect(loginExpired({ kind: "skipped" })).toBe(false);
  });

  it("ログアウトで取っておいた種を捨て、取得中の結果も採らない", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const { source, state } = setup({ gate });
    const pending = source.prefetch();
    source.drop();
    open();
    await pending;
    state.user = "u1";
    expect(source.take()).toBe(777);
  });

  it("固まった取得があっても、一定時間後には取り直せる", async () => {
    const gate = new Promise<void>(() => {});
    const { source, calls, state } = setup({ gate });
    void source.prefetch();
    void source.prefetch();
    expect(calls).toHaveLength(1);
    state.now += PREFETCH_STALE_MS;
    void source.prefetch();
    expect(calls).toHaveLength(2);
  });

  it("開発用の種の指定があれば、それで遊び、サーバーの種は使わず送らない", async () => {
    const { source, calls } = setup({});
    await source.prefetch();
    expect(source.take(42)).toBe(42);
    expect(await source.finish(endedState(), [])).toEqual({ kind: "skipped" });
    expect(calls.some((c) => c.url.endsWith("/result"))).toBe(false);
    expect(source.take()).toBe(1001);
  });
});

function endedState() {
  const g = new Game(() => 5);
  g.start();
  for (let i = 0; i < 4; i++) g.wait();
  return (g.session as NonNullable<typeof g.session>).state;
}

/** main.ts と同じ配線: 種は take、終了時に finish。 */
function wire(source: RankedSource) {
  const finished: Promise<unknown>[] = [];
  const game = new Game(
    () => source.take(),
    (state, record) => finished.push(source.finish(state, record)),
  );
  return { game, finished };
}

function playToTimeout(game: Game, slots: number[]): void {
  game.start();
  for (const s of slots) game.place(s);
  for (let i = 0; i < 400 && game.stage === "playing"; i++) game.tick(100);
}

describe("記録の送信", () => {
  it("サーバーの種で遊んだ終了時だけ、記録(だけ)を、本文の SHA-256 つきで送る", async () => {
    const { source, calls } = setup({});
    await source.prefetch();
    const { game, finished } = wire(source);
    playToTimeout(game, [0, 4]);
    expect(game.reason).toBe("timeout");
    const outcome = await finished[0];
    expect(outcome).toEqual({ kind: "sent" });
    const sent = calls.find((c) => c.url === "/api/sessions/s1/result");
    expect(sent?.method).toBe("POST");
    const body = JSON.parse(sent?.body ?? "null");
    expect(Object.keys(body)).toEqual(["record"]);
    expect(body.record.at(-1)).toBe("t");
    expect(sent?.headers["x-amz-content-sha256"]).toBe(await sha256Hex(sent?.body ?? ""));
  });

  it("未ログインでは送らない", async () => {
    const { source, calls } = setup({ user: null });
    const { game, finished } = wire(source);
    playToTimeout(game, [0]);
    expect(await finished[0]).toEqual({ kind: "skipped" });
    expect(calls).toHaveLength(0);
  });

  it("遊びの途中でログアウト・別の人に替わったら、送らない", async () => {
    const { source, calls, state } = setup({});
    await source.prefetch();
    const { game, finished } = wire(source);
    game.start();
    state.user = "u2";
    for (let i = 0; i < 400 && game.stage === "playing"; i++) game.tick(100);
    expect(await finished[0]).toEqual({ kind: "skipped" });
    expect(calls.some((c) => c.url.endsWith("/result"))).toBe(false);
  });

  it("二重に呼んでも、同じ遊びの記録は 1 回しか送らない", async () => {
    const { source, calls } = setup({});
    await source.prefetch();
    const { game, finished } = wire(source);
    playToTimeout(game, [0]);
    const state = (game.session as NonNullable<typeof game.session>).state;
    await finished[0];
    expect(await source.finish(state, game.session?.record ?? [])).toEqual({ kind: "skipped" });
    expect(calls.filter((c) => c.url.endsWith("/result"))).toHaveLength(1);
  });

  it("失敗は例外にならず種類で返り、再試行しない", async () => {
    const cases: [() => Response, string][] = [
      [() => json(401, { error: "unauthorized" }), "invalid_credentials"],
      [() => json(409, { error: "session_unavailable" }), "conflict"],
      [() => json(413, { error: "payload_too_large" }), "server"],
      [() => json(415, { error: "unsupported_media_type" }), "server"],
      [() => json(422, { error: "invalid_record" }), "server"],
      [() => json(400, { error: "invalid_json" }), "invalid_input"],
      [() => json(500, { error: "internal" }), "server"],
      [() => json(503, {}), "busy"],
    ];
    for (const [result, reason] of cases) {
      const { source, calls } = setup({ result });
      await source.prefetch();
      const { game, finished } = wire(source);
      playToTimeout(game, [0]);
      expect(await finished[0]).toEqual({ kind: "failed", reason });
      expect(calls.filter((c) => c.url.endsWith("/result"))).toHaveLength(1);
    }
  });

  it("通信できなくても、例外にならず network で返る", async () => {
    const down = new RankedSource(
      {
        request: async (_m, path) =>
          path === "/sessions"
            ? { ok: true, status: 201, data: { session_id: "s9", seed: 5 } }
            : { ok: false, kind: "network", code: null, retryAfterSec: null },
      },
      () => "u1",
      () => 1,
      () => 1,
    );
    await down.prefetch();
    const { game, finished } = wire(down);
    playToTimeout(game, [0]);
    expect(await finished[0]).toEqual({ kind: "failed", reason: "network" });
  });

  it("送信が終わっていなくても、もう一度は押せて、新しい種で始まる(送信は遊びを止めない)", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let resultCalled = false;
    const source = new RankedSource(
      {
        request: async (_m, path) => {
          if (path === "/sessions") {
            return { ok: true, status: 201, data: { session_id: "s1", seed: 1001 } };
          }
          resultCalled = true;
          await gate;
          return { ok: true, status: 200, data: {} };
        },
      },
      () => "u1",
      () => 1,
      () => 777,
    );
    await source.prefetch();
    const { game, finished } = wire(source);
    playToTimeout(game, [0]);
    expect(resultCalled).toBe(true);
    for (let i = 0; i < 200; i++) game.tick(100);
    expect(game.again(true)).toBe(true);
    expect(game.stage).toBe("playing");
    expect(game.session?.seed).toBe(777);
    open();
    expect(await finished[0]).toEqual({ kind: "sent" });
  });
});

describe("結果画面の一行", () => {
  it("送らなかったときは何も出さず、結果ごとに文が決まる", () => {
    expect(submitNote({ kind: "skipped" })).toBeNull();
    expect(submitNote("sending")).toBe(texts.submitSending);
    expect(submitNote({ kind: "sent" })).toBe(texts.submitDone);
    expect(submitNote({ kind: "failed", reason: "conflict" })).toBe(texts.submitConflict);
    expect(submitNote({ kind: "failed", reason: "invalid_credentials" })).toBe(
      texts.submitLoggedOut,
    );
    expect(submitNote({ kind: "failed", reason: "network" })).toBe(texts.submitNetwork);
    for (const reason of ["server", "busy", "invalid_input"] as const) {
      expect(submitNote({ kind: "failed", reason })).toBe(texts.submitFailed);
    }
  });
});

describe("記録と再生(AC-1・AC-2)", () => {
  type Act = { t: "place"; slot: number } | { t: "wait" } | { t: "tick"; ms: number };
  const acts = fc.array(
    fc.oneof(
      {
        weight: 10,
        arbitrary: fc.integer({ min: 0, max: 8 }).map((slot): Act => ({ t: "place", slot })),
      },
      { weight: 2, arbitrary: fc.constant<Act>({ t: "wait" }) },
      {
        weight: 3,
        arbitrary: fc.integer({ min: 0, max: 3000 }).map((ms): Act => ({ t: "tick", ms })),
      },
    ),
    { maxLength: 80 },
  );

  function play(seed: number, list: Act[]) {
    const seen: { served: number; turn: number; reason: string | undefined; record: Op[] }[] = [];
    const game = new Game(
      () => seed,
      (state, record) =>
        seen.push({
          served: state.served,
          turn: state.turn,
          reason: state.ended?.reason,
          record: [...record],
        }),
    );
    game.start();
    for (const a of list) {
      if (a.t === "place") game.place(a.slot, true);
      else if (a.t === "wait") game.wait(true);
      else game.tick(a.ms);
    }
    // 打ち切り: 時間切れまで待つ
    for (let i = 0; i < 1000 && game.stage === "playing"; i++) game.tick(100);
    return { game, seen };
  }

  it("画面が見た最終状態は、記録を再生した結果と一致し、終了の通知は 1 回だけ", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 - 1 }), acts, (seed, list) => {
        const { game, seen } = play(seed, list);
        expect(seen).toHaveLength(1);
        const end = seen[0]!;
        const v = verifyRecord(seed, end.record);
        expect(v.ok).toBe(true);
        if (!v.ok) return;
        expect(v.score).toBe(end.served);
        expect(v.turns).toBe(end.turn);
        expect(v.endReason).toBe(end.reason);
        expect(v.state).toEqual(game.session?.state);
        if (end.reason === "timeout") expect(end.record.at(-1)).toBe("t");
      }),
    );
  });

  it("種を固定した例: 時間切れで終わる記録は末尾が t で、点数と手数が再生と一致する", () => {
    const { game, seen } = play(1, [
      { t: "place", slot: 0 },
      { t: "place", slot: 5 },
    ]);
    expect(game.reason).toBe("timeout");
    expect(seen[0]?.record).toEqual([0, 5, "t"]);
    const v = verifyRecord(1, seen[0]?.record);
    expect(v.ok && v.score).toBe(seen[0]?.served);
  });
});
