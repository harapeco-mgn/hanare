import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createApiClient, EMPTY_SHA256, type FetchLike } from "./api";
import {
  NAME_SHOW_MAX,
  RANKING_LIMIT,
  RELOAD_COOLDOWN_MS,
  RETRY_AFTER_MAX_MS,
  RankingBoard,
  buildRows,
  cleanName,
  isSelf,
  nextAllowedAt,
  rowText,
  stateNote,
} from "./ranking";
import { allRankingTexts, rankingTexts } from "./rankingTexts";

const entry = (rank: number, name = `n${rank}`, score = 30 - rank) => ({ rank, name, score });
const list = (n: number) => Array.from({ length: n }, (_, i) => entry(i + 1));

describe("buildRows", () => {
  it("空は空の配列", () => {
    expect(buildRows({ board: "b", entries: [] })).toEqual([]);
  });

  it("1 件", () => {
    expect(buildRows({ board: "b", entries: [entry(1, "たろう", 12)] })).toEqual([
      { rank: 1, name: "たろう", score: 12 },
    ]);
  });

  it("上限の 20 件はそのまま、超えて届いたら先頭の 20 件だけ", () => {
    expect(buildRows({ entries: list(RANKING_LIMIT) })).toHaveLength(20);
    const over = buildRows({ entries: list(25) });
    expect(over).toHaveLength(20);
    expect(over?.[19]?.rank).toBe(20);
  });

  it("user_id や log などの余分な項目は、行に写さない", () => {
    const rows = buildRows({ entries: [{ ...entry(1), user_id: "u1", log: "tt" }] });
    expect(Object.keys(rows?.[0] ?? {}).sort()).toEqual(["name", "rank", "score"]);
  });

  it("形が想定と違うものは null", () => {
    const bad: unknown[] = [
      null,
      "x",
      [],
      {},
      { entries: "x" },
      { entries: [null] },
      { entries: ["a"] },
      { entries: [{ rank: "1", name: "a", score: 1 }] },
      { entries: [{ rank: 1, name: 5, score: 1 }] },
      { entries: [{ rank: 1, name: "a", score: "1" }] },
      { entries: [{ rank: 1, name: "a", score: 1.5 }] },
      { entries: [{ rank: 1, name: "a", score: -1 }] },
      { entries: [{ rank: 1, name: "a", score: Number.NaN }] },
      { entries: [{ rank: 1, name: "", score: 1 }] },
      { entries: [{ rank: 1, name: "\u0000‏", score: 1 }] },
      { entries: [{ rank: 1, name: "a" }] },
    ];
    for (const b of bad) expect(buildRows(b), JSON.stringify(b)).toBeNull();
  });

  it("順位が 1 始まりの連番でなければ null(飛び・重複・0 始まり・逆順)", () => {
    for (const ranks of [[2], [0, 1], [1, 3], [1, 1], [2, 1]]) {
      expect(buildRows({ entries: ranks.map((r) => entry(r)) }), ranks.join()).toBeNull();
    }
  });

  it("同じ名前が複数行あっても、そのまま並べる(順位も API のまま)", () => {
    const rows = buildRows({ entries: [entry(1, "はな", 9), entry(2, "はな", 7)] });
    expect(rows?.map((r) => r.name)).toEqual(["はな", "はな"]);
    expect(rows?.map((r) => r.rank)).toEqual([1, 2]);
  });

  it("名前は制御文字を除き、長ければ切り詰める", () => {
    expect(cleanName("a\u0000b\n c‮d")).toBe("ab cd");
    expect(cleanName("あ".repeat(12))).toBe("あ".repeat(12));
    const long = cleanName("あ".repeat(13));
    expect([...long]).toHaveLength(NAME_SHOW_MAX);
    expect(long.endsWith("…")).toBe(true);
    expect([...cleanName("😀".repeat(30))]).toHaveLength(NAME_SHOW_MAX);
  });

  it("HTML らしい名前も、文字列のまま持つ(出すのは textContent だけ)", () => {
    expect(cleanName("<img onerror=x>")).toBe("<img onerro…");
    expect(buildRows({ entries: [entry(1, "<b>a</b>")] })?.[0]?.name).toBe("<b>a</b>");
  });

  it("性質: どんな入力でも、例外にならず、返る行は連番・上限内・名前は上限内", () => {
    fc.assert(
      fc.property(fc.anything(), (data) => {
        const rows = buildRows(data);
        if (rows === null) return;
        expect(rows.length).toBeLessThanOrEqual(RANKING_LIMIT);
        rows.forEach((r, i) => {
          expect(r.rank).toBe(i + 1);
          expect([...r.name].length).toBeLessThanOrEqual(NAME_SHOW_MAX);
        });
      }),
    );
    fc.assert(
      fc.property(fc.string({ unit: "binary" }), (name) => {
        expect([...cleanName(name)].length).toBeLessThanOrEqual(NAME_SHOW_MAX);
      }),
    );
  });
});

describe("表示の部品", () => {
  it("自分の行は、表示名が同じ行だけ(ログアウト中は無し)", () => {
    const row = { rank: 1, name: "たろう", score: 3 };
    expect(isSelf(row, "たろう")).toBe(true);
    expect(isSelf(row, "はな")).toBe(false);
    expect(isSelf(row, null)).toBe(false);
  });

  it("1 行の文字", () => {
    expect(rowText({ rank: 3, name: "はな", score: 12 })).toEqual({
      rank: "3位",
      name: "はな",
      score: "12人",
    });
  });

  it("状態の一言", () => {
    expect(stateNote({ kind: "idle" })).toBeNull();
    expect(stateNote({ kind: "rows", rows: [] })).toBeNull();
    expect(stateNote({ kind: "loading" })).toBe(rankingTexts.loading);
    expect(stateNote({ kind: "empty" })).toBe(rankingTexts.empty);
    expect(stateNote({ kind: "failed", reason: "network" })).toBe(rankingTexts.network);
    expect(stateNote({ kind: "failed", reason: "busy" })).toBe(rankingTexts.busy);
    expect(stateNote({ kind: "failed", reason: "server" })).toBe(rankingTexts.server);
  });

  it("文字列に、避ける言葉が無い", () => {
    for (const text of allRankingTexts()) {
      for (const word of ["隣", "水", "しずく"]) expect(text, text).not.toContain(word);
    }
  });
});

function setup(respond: () => Response | Promise<Response>) {
  const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
  const clock = { now: 10_000 };
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: String(init.method),
      headers: init.headers as Record<string, string>,
    });
    return respond();
  };
  const board = new RankingBoard(createApiClient(fetchFn), () => clock.now);
  return { board, calls, clock };
}
const ok = (entries: unknown[]) => new Response(JSON.stringify({ board: "b", entries }));

describe("RankingBoard", () => {
  it("GET /api/rankings を、空の本文のハッシュ付きで呼ぶ", async () => {
    const { board, calls } = setup(() => ok([entry(1)]));
    const state = await board.load();
    expect(state).toEqual({ kind: "rows", rows: [{ rank: 1, name: "n1", score: 29 }] });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/rankings");
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers["x-amz-content-sha256"]).toBe(EMPTY_SHA256);
  });

  it("空の応答は empty", async () => {
    const { board } = setup(() => ok([]));
    expect(await board.load()).toEqual({ kind: "empty" });
  });

  it("取得中の連打は、同じ要求を共有して 1 回しか送らない", async () => {
    let release: (r: Response) => void = () => {};
    const { board, calls } = setup(() => new Promise<Response>((r) => (release = r)));
    const a = board.load();
    const b = board.load();
    expect(board.state.kind).toBe("loading");
    expect(board.ready).toBe(false);
    release(ok([entry(1)]));
    expect(await a).toBe(await b);
    expect(calls).toHaveLength(1);
  });

  it("取り終えてから間隔が空くまでは、取り直さず前の状態を返す", async () => {
    const { board, calls, clock } = setup(() => ok([entry(1)]));
    await board.load();
    clock.now += RELOAD_COOLDOWN_MS - 1;
    expect(board.ready).toBe(false);
    expect((await board.load()).kind).toBe("rows");
    expect(calls).toHaveLength(1);
    clock.now += 1;
    expect(board.ready).toBe(true);
    await board.load();
    expect(calls).toHaveLength(2);
  });

  it("通信の失敗は network、例外にしない", async () => {
    const { board } = setup(() => Promise.reject(new Error("x")));
    expect(await board.load()).toEqual({ kind: "failed", reason: "network" });
  });

  it("503 は busy。Retry-After が長ければ、その間は取り直さない", async () => {
    const { board, calls, clock } = setup(
      () => new Response("{}", { status: 503, headers: { "retry-after": "30" } }),
    );
    expect(await board.load()).toEqual({ kind: "failed", reason: "busy" });
    clock.now += 29_000;
    await board.load();
    expect(calls).toHaveLength(1);
    clock.now += 1_000;
    await board.load();
    expect(calls).toHaveLength(2);
  });

  it("500 と、形の違う応答は server。直ったあとは取り直せる", async () => {
    let n = 0;
    const { board, clock } = setup(() => {
      n += 1;
      if (n === 1) return new Response("{}", { status: 500 });
      if (n === 2) return ok([entry(2)]);
      return ok([entry(1)]);
    });
    expect(await board.load()).toEqual({ kind: "failed", reason: "server" });
    clock.now += RELOAD_COOLDOWN_MS;
    expect(await board.load()).toEqual({ kind: "failed", reason: "server" });
    clock.now += RELOAD_COOLDOWN_MS;
    expect((await board.load()).kind).toBe("rows");
  });

  it("本文が JSON でない成功は server", async () => {
    const { board } = setup(() => new Response("<html>", { status: 200 }));
    expect(await board.load()).toEqual({ kind: "failed", reason: "server" });
  });

  it("429 の Retry-After も busy として待つ", async () => {
    const { board, calls, clock } = setup(
      () => new Response("{}", { status: 429, headers: { "retry-after": "20" } }),
    );
    expect(await board.load()).toEqual({ kind: "failed", reason: "busy" });
    clock.now += 19_000;
    await board.load();
    expect(calls).toHaveLength(1);
    clock.now += 1_000;
    await board.load();
    expect(calls).toHaveLength(2);
  });

  it("Retry-After が極端に大きくても、60 秒で頭打ち", async () => {
    const { board, calls, clock } = setup(
      () => new Response("{}", { status: 503, headers: { "retry-after": "999999" } }),
    );
    await board.load();
    clock.now += RETRY_AFTER_MAX_MS - 1;
    expect(board.ready).toBe(false);
    clock.now += 1;
    expect(board.ready).toBe(true);
    await board.load();
    expect(calls).toHaveLength(2);
  });

  it("時計が戻っても、待ちは延びない(今を基準に引き直す)", async () => {
    const { board, clock } = setup(() => ok([entry(1)]));
    await board.load();
    clock.now -= 3_600_000;
    expect(board.ready).toBe(false);
    clock.now += RELOAD_COOLDOWN_MS - 1;
    expect(board.ready).toBe(false);
    clock.now += 1;
    expect(board.ready).toBe(true);
  });

  it("client が投げても failed(network) で、取得中のまま残らない", async () => {
    const client = {
      request: () => Promise.reject(new Error("x")),
    } as unknown as ConstructorParameters<typeof RankingBoard>[0];
    const clock = { now: 0 };
    const board = new RankingBoard(client, () => clock.now);
    expect(await board.load()).toEqual({ kind: "failed", reason: "network" });
    clock.now += RELOAD_COOLDOWN_MS;
    expect(board.ready).toBe(true);
  });

  it("時計が投げても、取得中のまま残らない", async () => {
    let broken = false;
    const client = createApiClient(async () => ok([entry(1)]));
    const board = new RankingBoard(client, () => {
      if (broken) throw new Error("clock");
      return 0;
    });
    broken = false;
    const p = board.load();
    broken = true;
    expect((await p).kind).toBe("rows");
    broken = false;
    expect(board.ready).toBe(true);
  });
});

describe("nextAllowedAt", () => {
  it("Retry-After が無ければ最短の間隔、あっても上限まで", () => {
    expect(nextAllowedAt(100, null)).toBe(100 + RELOAD_COOLDOWN_MS);
    expect(nextAllowedAt(100, 1)).toBe(100 + RELOAD_COOLDOWN_MS);
    expect(nextAllowedAt(100, 30)).toBe(100 + 30_000);
    expect(nextAllowedAt(100, 1e9)).toBe(100 + RETRY_AFTER_MAX_MS);
  });
});
