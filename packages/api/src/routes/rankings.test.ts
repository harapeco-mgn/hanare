import { RULE_VERSION } from "@hanare/rules";
import { BatchGetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { TABLES } from "../db/config";
import type { Db } from "../db/client";
import { createMemoryDb } from "../db/memory";
import { boardName, putScore, submitScore } from "../db/scores";
import { createUser, toNameKey } from "../db/users";
import { RANKING_FETCH, RANKING_MAX_AGE_SECONDS, RANKING_SIZE } from "./rankings";

const T0 = 1_800_000_000_000;
const BOARD = boardName("score_attack", RULE_VERSION);

function setup(wrap: (db: Db) => Db = (d) => d, clock: { now: number } = { now: T0 }) {
  const db = createMemoryDb();
  const lines: string[] = [];
  const app = createApp({
    db: wrap(db),
    nowMs: () => clock.now,
    nameBlocklist: [],
    getSigningKey: async () => new Uint8Array(32),
    log: (l) => lines.push(l),
  });
  const addUser = (name: string, userId: string) =>
    createUser(db, {
      userId,
      displayName: name,
      passwordHash: "PH-SECRET",
      recoveryHash: "RH-SECRET",
      createdAt: new Date(T0),
    });
  let n = 0;
  const addScore = (name: string, userId: string, score: number, atMs: number, board = BOARD) =>
    putScore(db, {
      sessionId: `s${++n}`,
      board,
      userId,
      nameKey: toNameKey(name),
      score,
      turns: 5,
      log: [1, 2, "t"],
      createdAt: new Date(atMs),
    });
  // 本番の提出と同じ経路(人ごとの最高点の行)。
  const submit = (name: string, userId: string, score: number, atMs: number, board = BOARD) =>
    submitScore(db, {
      sessionId: `s${++n}`,
      board,
      userId,
      nameKey: toNameKey(name),
      score,
      turns: 5,
      log: [1, 2, "t"],
      createdAt: new Date(atMs),
    });
  const get = (path = "/rankings") => app.request(path);
  return { db, lines, app, addUser, addScore, submit, get };
}

type Body = { board: string; entries: { rank: number; name: string; score: number }[] };

describe("GET /rankings", () => {
  it("点数の大きい順、同点は先に出した人が上。順位は連番", async () => {
    const t = setup();
    for (const [name, id] of [
      ["はなこ", "U1"],
      ["たろう", "U2"],
      ["じろう", "U3"],
    ] as const) {
      await t.addUser(name, id);
    }
    await t.addScore("はなこ", "U1", 40, T0 + 3000);
    await t.addScore("たろう", "U2", 50, T0 + 2000);
    await t.addScore("じろう", "U3", 40, T0 + 1000);
    const res = await t.get();
    expect(res.status).toBe(200);
    expect((await res.json()) as Body).toEqual({
      board: BOARD,
      entries: [
        { rank: 1, name: "たろう", score: 50 },
        { rank: 2, name: "じろう", score: 40 },
        { rank: 3, name: "はなこ", score: 40 },
      ],
    });
  });

  it("空でも 200 で entries は空", async () => {
    const res = await setup().get();
    expect(res.status).toBe(200);
    expect((await res.json()) as Body).toEqual({ board: BOARD, entries: [] });
  });

  it("件数は RANKING_SIZE を超えない", async () => {
    const t = setup();
    for (let i = 0; i < RANKING_SIZE + 10; i++) {
      await t.addUser(`n${i}`, `U${i}`);
      await t.addScore(`n${i}`, `U${i}`, i + 1, T0 + i);
    }
    const body = (await (await t.get("/rankings?limit=1000&board=x")).json()) as Body;
    expect(body.entries).toHaveLength(RANKING_SIZE);
    expect(body.entries[0]).toEqual({
      rank: 1,
      name: `n${RANKING_SIZE + 9}`,
      score: RANKING_SIZE + 10,
    });
    expect(body.board).toBe(BOARD);
  });

  it("板は現行の版で固定で、クエリでは変えられず、別の板の記録は出ない", async () => {
    const t = setup();
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 99, T0, boardName("score_attack", RULE_VERSION + 1));
    await t.addScore("はなこ", "U1", 5, T0 + 1);
    const body = (await (
      await t.get(`/rankings?board=${encodeURIComponent("score_attack#v" + (RULE_VERSION + 1))}`)
    ).json()) as Body;
    expect(body.entries).toEqual([{ rank: 1, name: "はなこ", score: 5 }]);
  });

  it("応答に log・user_id・name_key・ハッシュ・session_id・turns が含まれない", async () => {
    const t = setup();
    await t.addUser("はなこ", "U-SECRET-ID");
    await t.addScore("はなこ", "U-SECRET-ID", 7, T0);
    const res = await t.get();
    const text = await res.text();
    for (const bad of [
      "log",
      "user_id",
      "U-SECRET-ID",
      "name_key",
      "hash",
      "SECRET",
      "session_id",
      "turns",
      "created_at",
    ]) {
      expect(text).not.toContain(bad);
    }
    const body = JSON.parse(text) as Body;
    expect(Object.keys(body).sort()).toEqual(["board", "entries"]);
    expect(Object.keys(body.entries[0]!).sort()).toEqual(["name", "rank", "score"]);
  });

  it("退会した人(users の行が無い)の記録は出ず、順位は飛ばない", async () => {
    const t = setup();
    await t.addUser("はなこ", "U1");
    await t.addUser("たろう", "U2");
    await t.addScore("はなこ", "U1", 30, T0);
    await t.addScore("たろう", "U2", 50, T0 + 1);
    t.db.tables.get(TABLES.users)!.delete(toNameKey("たろう"));
    const body = (await (await t.get()).json()) as Body;
    expect(body.entries).toEqual([{ rank: 1, name: "はなこ", score: 30 }]);
  });

  it("退会後に同じ名前を別人が取り直しても、前の人の記録は出ない", async () => {
    const t = setup();
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 30, T0);
    t.db.tables.get(TABLES.users)!.delete(toNameKey("はなこ"));
    await t.addUser("はなこ", "U9");
    const body = (await (await t.get()).json()) as Body;
    expect(body.entries).toEqual([]);
  });

  it("name_key の無い古い行は落ちずに除外する", async () => {
    const t = setup();
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 30, T0);
    await t.addScore("はなこ", "U1", 80, T0 + 1);
    const scores = t.db.tables.get(TABLES.scores)!;
    for (const row of scores.values()) if (row["score"] === 80) delete row["name_key"];
    const res = await t.get();
    expect(res.status).toBe(200);
    expect(((await res.json()) as Body).entries).toEqual([{ rank: 1, name: "はなこ", score: 30 }]);
  });

  it("除外が出ても、上限の倍まで読んで件数を補う", async () => {
    const t = setup();
    for (let i = 0; i < RANKING_FETCH; i++) {
      await t.addUser(`n${i}`, `U${i}`);
      await t.addScore(`n${i}`, `U${i}`, 1000 + i, T0 + i);
    }
    // 上位 5 人が退会
    for (let i = RANKING_FETCH - 5; i < RANKING_FETCH; i++) {
      t.db.tables.get(TABLES.users)!.delete(toNameKey(`n${i}`));
    }
    const body = (await (await t.get()).json()) as Body;
    expect(body.entries).toHaveLength(RANKING_SIZE);
    expect(body.entries[0]!.name).toBe(`n${RANKING_FETCH - 6}`);
    expect(body.entries.map((e) => e.rank)).toEqual(
      Array.from({ length: RANKING_SIZE }, (_, i) => i + 1),
    );
  });

  it("読み取りは GSI のクエリ 1 回と users の BatchGet 1 回だけ", async () => {
    const calls: string[] = [];
    const t = setup((db) => ({
      send: (async (c: unknown) => {
        calls.push((c as { constructor: { name: string } }).constructor.name);
        return db.send(c as never);
      }) as Db["send"],
    }));
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 1, T0);
    calls.length = 0;
    await t.get();
    expect(calls).toEqual(["QueryCommand", "BatchGetCommand"]);
  });

  it("旧形式の行(同じ人に複数行)があっても、users のキーは重複させず、1 人 1 行(最高点)で返す", async () => {
    const keys: number[] = [];
    const t = setup((db) => ({
      send: (async (c: unknown) => {
        if (c instanceof BatchGetCommand)
          keys.push(c.input.RequestItems![TABLES.users]!.Keys!.length);
        return db.send(c as never);
      }) as Db["send"],
    }));
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 1, T0);
    await t.addScore("はなこ", "U1", 2, T0 + 1);
    const body = (await (await t.get()).json()) as Body;
    expect(keys).toEqual([1]);
    expect(body.entries).toEqual([{ rank: 1, name: "はなこ", score: 2 }]);
  });

  describe("#75: 1 人 1 行(人ごとの最高点)", () => {
    it("AC-1: 同じ人が何度出しても最高点の 1 行だけ。更新・低い点が後から・同点", async () => {
      const t = setup();
      await t.addUser("はなこ", "U1");
      await t.addUser("たろう", "U2");
      await t.submit("はなこ", "U1", 10, T0);
      await t.submit("はなこ", "U1", 30, T0 + 1);
      await t.submit("はなこ", "U1", 20, T0 + 2);
      await t.submit("はなこ", "U1", 30, T0 + 3);
      await t.submit("たろう", "U2", 30, T0 + 4);
      const body = (await (await t.get()).json()) as Body;
      expect(body).toEqual({
        board: BOARD,
        entries: [
          { rank: 1, name: "はなこ", score: 30 },
          { rank: 2, name: "たろう", score: 30 },
        ],
      });
    });

    it("AC-2: 上限 20 件に 20 人分が入る(1 人が複数行で埋めない)", async () => {
      const t = setup();
      for (let u = 1; u <= 25; u++) await t.addUser(`ユーザー${u}`, `U${u}`);
      // 1 人目だけが 30 回出す。旧形式なら上位 20 件を 1 人が埋める。
      for (let i = 0; i < 30; i++) await t.submit("ユーザー1", "U1", 1000 + i, T0 + i);
      for (let u = 2; u <= 25; u++) await t.submit(`ユーザー${u}`, `U${u}`, u, T0 + 100 + u);
      const body = (await (await t.get()).json()) as Body;
      expect(body.entries).toHaveLength(RANKING_SIZE);
      expect(new Set(body.entries.map((e) => e.name)).size).toBe(RANKING_SIZE);
      expect(body.entries[0]).toEqual({ rank: 1, name: "ユーザー1", score: 1029 });
      expect(body.entries[1]).toEqual({ rank: 2, name: "ユーザー25", score: 25 });
    });

    it("読み取りは Query 1 + BatchGet 1 のまま", async () => {
      const calls: string[] = [];
      const t = setup((db) => ({
        send: (async (c: unknown) => {
          calls.push((c as object).constructor.name);
          return db.send(c as never);
        }) as Db["send"],
      }));
      await t.addUser("はなこ", "U1");
      await t.submit("はなこ", "U1", 5, T0);
      await t.submit("はなこ", "U1", 9, T0 + 1);
      await t.get();
      expect(calls).toEqual(["QueryCommand", "BatchGetCommand"]);
    });

    it("板ごとに別の行。別の版の板の点数は混ざらない", async () => {
      const t = setup();
      await t.addUser("はなこ", "U1");
      await t.submit("はなこ", "U1", 50, T0, "score_attack#v0");
      await t.submit("はなこ", "U1", 7, T0 + 1);
      const body = (await (await t.get()).json()) as Body;
      expect(body.entries).toEqual([{ rank: 1, name: "はなこ", score: 7 }]);
    });
  });

  it("記録が無ければ users は読まない", async () => {
    const calls: unknown[] = [];
    const t = setup((db) => ({
      send: (async (c: unknown) => {
        calls.push(c);
        return db.send(c as never);
      }) as Db["send"],
    }));
    await t.get();
    expect(calls.every((c) => c instanceof QueryCommand)).toBe(true);
  });

  it("共有キャッシュできる。エラーはキャッシュさせない", async () => {
    const ok = await setup().get();
    expect(ok.headers.get("cache-control")).toBe(`public, max-age=${RANKING_MAX_AGE_SECONDS}`);
    const t = setup(() => ({
      send: async () => {
        throw new Error("boom");
      },
    }));
    const bad = await t.get();
    expect(bad.status).toBe(500);
    expect(bad.headers.get("cache-control")).toBe("no-store");
    expect(await bad.json()).toEqual({ error: "internal" });
  });

  it("users の未処理キーが残ったら、部分的な結果を返さず 503", async () => {
    const t = setup((db) => ({
      send: (async (c: unknown) => {
        if (c instanceof BatchGetCommand) {
          return {
            Responses: {},
            UnprocessedKeys: { [TABLES.users]: { Keys: [{ name_key: "x" }] } },
          };
        }
        return db.send(c as never);
      }) as Db["send"],
    }));
    await t.addUser("はなこ", "U1");
    await t.addScore("はなこ", "U1", 1, T0);
    const res = await t.get();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("容量超過の例外は 503 + Retry-After + no-store、他の例外は 500(name で判定)", async () => {
    const failWith = (name: string, message: string) =>
      setup(() => ({
        send: async () => {
          const e = new Error(message);
          e.name = name;
          throw e;
        },
      }));
    const th = await failWith("ProvisionedThroughputExceededException", "x").get();
    expect(th.status).toBe(503);
    expect(th.headers.get("retry-after")).toBe("5");
    expect(th.headers.get("cache-control")).toBe("no-store");
    expect(await th.json()).toEqual({ error: "busy" });
    const other = await failWith("Error", "ProvisionedThroughputExceededException").get();
    expect(other.status).toBe(500);
    expect(other.headers.get("retry-after")).toBeNull();
  });

  it("ログには件数だけで、名前・user_id は出ない", async () => {
    const t = setup();
    await t.addUser("はなこ", "U-ID-1");
    await t.addScore("はなこ", "U-ID-1", 1, T0);
    await t.get();
    const log = t.lines.join("\n");
    expect(log).toContain("rankings_read");
    expect(log).not.toContain("はなこ");
    expect(log).not.toContain("U-ID-1");
  });

  it("POST は受け付けない", async () => {
    const res = await setup().app.request("/rankings", { method: "POST" });
    expect(res.status).toBe(404);
  });

  describe("インスタンス内キャッシュ", () => {
    function counted(clock: { now: number }) {
      const calls: string[] = [];
      let fail = false;
      const t = setup(
        (db) => ({
          send: (async (c: unknown) => {
            calls.push((c as { constructor: { name: string } }).constructor.name);
            if (fail) throw new Error("boom");
            return db.send(c as never);
          }) as Db["send"],
        }),
        clock,
      );
      return { t, calls, setFail: (v: boolean) => (fail = v) };
    }

    it("30 秒以内の 2 回目は DB を呼ばず、30 秒後は再取得する", async () => {
      const clock = { now: T0 };
      const { t, calls } = counted(clock);
      await t.addUser("はなこ", "U1");
      await t.addScore("はなこ", "U1", 1, T0);
      calls.length = 0;
      const a = await (await t.get()).json();
      expect(calls).toEqual(["QueryCommand", "BatchGetCommand"]);
      clock.now = T0 + RANKING_MAX_AGE_SECONDS * 1000 - 1;
      expect(await (await t.get()).json()).toEqual(a);
      expect(calls).toHaveLength(2);
      clock.now = T0 + RANKING_MAX_AGE_SECONDS * 1000;
      await t.get();
      expect(calls).toHaveLength(4);
    });

    it("失敗はキャッシュされず、次の呼び出しで取り直す", async () => {
      const clock = { now: T0 };
      const { t, calls, setFail } = counted(clock);
      setFail(true);
      expect((await t.get()).status).toBe(500);
      setFail(false);
      expect((await t.get()).status).toBe(200);
      const n = calls.length;
      await t.get();
      expect(calls).toHaveLength(n);
    });

    it("同時 5 本でも DB 呼び出しは 1 回分", async () => {
      const clock = { now: T0 };
      const { t, calls } = counted(clock);
      await t.addUser("はなこ", "U1");
      await t.addScore("はなこ", "U1", 1, T0);
      calls.length = 0;
      const rs = await Promise.all(Array.from({ length: 5 }, () => t.get()));
      expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(calls).toEqual(["QueryCommand", "BatchGetCommand"]);
    });

    it("同時取得が失敗したら全員が失敗し、共有は解除される", async () => {
      const clock = { now: T0 };
      const { t, calls, setFail } = counted(clock);
      setFail(true);
      const rs = await Promise.all(Array.from({ length: 3 }, () => t.get()));
      expect(rs.map((r) => r.status)).toEqual([500, 500, 500]);
      expect(calls).toHaveLength(1);
      setFail(false);
      expect((await t.get()).status).toBe(200);
    });

    it("アプリごとに独立(別のアプリには漏れない)", async () => {
      const a = setup();
      const b = setup();
      await a.addUser("はなこ", "U1");
      await a.addScore("はなこ", "U1", 1, T0);
      expect(((await (await a.get()).json()) as Body).entries).toHaveLength(1);
      expect(((await (await b.get()).json()) as Body).entries).toHaveLength(0);
    });
  });
});
