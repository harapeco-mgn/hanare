import { RULE_VERSION } from "@hanare/rules";
import { BatchGetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { TABLES } from "../db/config";
import type { Db } from "../db/client";
import { createMemoryDb } from "../db/memory";
import { boardName, putScore } from "../db/scores";
import { createUser, toNameKey } from "../db/users";
import { RANKING_FETCH, RANKING_MAX_AGE_SECONDS, RANKING_SIZE } from "./rankings";

const T0 = 1_800_000_000_000;
const BOARD = boardName("score_attack", RULE_VERSION);

function setup(wrap: (db: Db) => Db = (d) => d) {
  const db = createMemoryDb();
  const lines: string[] = [];
  const app = createApp({
    db: wrap(db),
    nowMs: () => T0,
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
  const get = (path = "/rankings") => app.request(path);
  return { db, lines, app, addUser, addScore, get };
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

  it("同じ人の記録が複数あっても、users のキーは重複させずに引く", async () => {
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
    expect(body.entries.map((e) => e.score)).toEqual([2, 1]);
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

  it("users の未処理キーが残ったら、部分的な結果を返さず 500", async () => {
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
    expect((await t.get()).status).toBe(500);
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
});
