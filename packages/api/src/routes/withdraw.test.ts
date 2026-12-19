import { RULE_VERSION, createInitialState, step, type Op } from "@hanare/rules";
import { BatchWriteCommand, DeleteCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { TABLES } from "../db/config";
import type { Db } from "../db/client";
import { createMemoryDb } from "../db/memory";
import { boardName, getBestScore, getScore, putScore, submitScore } from "../db/scores";
import { createSession } from "../db/sessions";
import { getLoginRecord } from "../db/users";
import { WITHDRAW_BATCH_PAUSE_MS, WITHDRAW_MAX_BATCHES } from "./withdraw";

const T0 = 1_800_000_000_000;
const PW = "hunter2-hunter2";
const KEY = new Uint8Array(32).fill(5);
const SEED = 2894012345;
const BOARD = boardName("score_attack", RULE_VERSION);

function makeRecord(seed: number, n: number): Op[] {
  let state = createInitialState(seed);
  const ops: Op[] = [];
  while (ops.length < n && state.ended === null) {
    let moved = false;
    for (let slot = 0; slot < 9; slot++) {
      const r = step(state, slot);
      if (r.valid) {
        state = r.state;
        ops.push(slot);
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  if (state.ended === null) ops.push("t");
  return ops;
}

function setup(opts: { wrap?: (db: Db) => Db; pageSize?: number } = {}) {
  const memory = createMemoryDb(opts.pageSize ? { queryPageSize: opts.pageSize } : {});
  const db = opts.wrap ? opts.wrap(memory) : memory;
  const lines: string[] = [];
  const sleeps: number[] = [];
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => T0,
    newUserId: () => `U${++n}`,
    newRecoveryCode: () => "ABCD-EFGH-JKMN-PQRS-TVWX",
    scryptParams: { N: 16, r: 8, p: 1 },
    nameBlocklist: [],
    getSigningKey: async () => KEY,
    log: (l) => lines.push(l),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  const post = (path: string, body: unknown, cookie?: string) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  const register = async (name: string): Promise<string> => {
    await post("/users", { name, password: PW });
    const res = await post("/login", { name, password: PW });
    return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  };
  const withdraw = (cookie: string | undefined, body: unknown = { password: PW }) =>
    app.request("/me", {
      method: "DELETE",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  let s = 0;
  const addScores = async (name: string, userId: string, count: number, board = BOARD) => {
    for (let i = 0; i < count; i++) {
      await putScore(memory, {
        sessionId: `${userId}-${board}-${++s}`,
        board,
        userId,
        nameKey: name.toLowerCase(),
        score: 10 + i,
        turns: 3,
        log: [1, "t"],
        createdAt: new Date(T0 + s),
      });
    }
  };
  const scoreIds = () => [...(memory.tables.get(TABLES.scores)?.keys() ?? [])];
  const hasUser = (key: string) => memory.tables.get(TABLES.users)?.has(key) ?? false;
  return { memory, lines, sleeps, app, post, register, withdraw, addScores, scoreIds, hasUser };
}

describe("DELETE /me", () => {
  it("AC-1/AC-3: 自分の users と scores だけが消え、他人の記録は残る。204 でクッキーを失効させる", async () => {
    const t = setup();
    const cookie = await t.register("Hanako");
    await t.register("Taro");
    await t.addScores("Hanako", "U1", 3);
    await t.addScores("Taro", "U2", 2);
    const res = await t.withdraw(cookie);
    expect(res.status).toBe(204);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("__Host-session=;");
    expect(setCookie).toContain("Max-Age=0");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("HttpOnly");
    expect(t.hasUser("hanako")).toBe(false);
    expect(t.hasUser("taro")).toBe(true);
    expect(t.scoreIds().filter((id) => id.startsWith("U1-"))).toEqual([]);
    expect(t.scoreIds().filter((id) => id.startsWith("U2-"))).toHaveLength(2);
  });

  it("#75 AC-3: 人ごとの最高点の行も、更新を重ねた後に全部消える。他人のは残る", async () => {
    const t = setup();
    const cookie = await t.register("Hanako");
    await t.register("Taro");
    const sub = (userId: string, board: string, score: number, i: number) =>
      submitScore(t.memory, {
        sessionId: `X${i}`,
        board,
        userId,
        nameKey: userId === "U1" ? "hanako" : "taro",
        score,
        turns: 1,
        log: [1, "t"],
        createdAt: new Date(T0 + i),
      });
    const current = boardName("score_attack", RULE_VERSION);
    await sub("U1", current, 5, 1);
    await sub("U1", current, 9, 2);
    await sub("U1", current, 7, 3);
    await sub("U2", current, 4, 5);
    expect(await getBestScore(t.memory, current, "U1")).toMatchObject({ score: 9 });
    expect((await t.withdraw(cookie)).status).toBe(204);
    expect(await getBestScore(t.memory, current, "U1")).toBeUndefined();
    expect(await getBestScore(t.memory, current, "U2")).toMatchObject({ score: 4 });
    expect(t.scoreIds()).toHaveLength(1);
  });

  it("AC-2: 退会後のログインと記録送信と退会の再実行が拒否される", async () => {
    const t = setup();
    const cookie = await t.register("Hanako");
    await createSession(t.memory, {
      sessionId: "S1",
      seed: SEED,
      ruleVersion: RULE_VERSION,
      nowSec: Math.floor(T0 / 1000),
    });
    expect((await t.withdraw(cookie)).status).toBe(204);
    expect((await t.post("/login", { name: "Hanako", password: PW })).status).toBe(401);
    const sub = await t.post("/sessions/S1/result", { record: makeRecord(SEED, 6) }, cookie);
    expect(sub.status).toBe(401);
    expect(await getScore(t.memory, "S1")).toBeUndefined();
    expect((await t.withdraw(cookie)).status).toBe(401);
  });

  it("退会後に同じ名前を別人が取っても、古いトークンでは何も消えない", async () => {
    const t = setup();
    const old = await t.register("Hanako");
    expect((await t.withdraw(old)).status).toBe(204);
    await t.register("Hanako");
    await t.addScores("Hanako", "U3", 1);
    expect((await t.withdraw(old)).status).toBe(401);
    expect(t.hasUser("hanako")).toBe(true);
    expect(t.scoreIds()).toHaveLength(1);
  });

  it("ランキングから消える", async () => {
    const t = setup();
    const cookie = await t.register("Hanako");
    await t.addScores("Hanako", "U1", 1);
    await t.withdraw(cookie);
    const res = await t.app.request("/rankings");
    expect(((await res.json()) as { entries: unknown[] }).entries).toEqual([]);
  });

  describe("本人確認", () => {
    it("未ログインは 401 unauthorized。何も消えない", async () => {
      const t = setup();
      await t.register("Hanako");
      await t.addScores("Hanako", "U1", 1);
      const res = await t.withdraw(undefined);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
      expect(t.scoreIds()).toHaveLength(1);
    });

    it("パスワードが違うと 401 invalid_credentials で、何も消えない", async () => {
      const t = setup();
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 1);
      const res = await t.withdraw(cookie, { password: "wrong-password!" });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_credentials" });
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(t.hasUser("hanako")).toBe(true);
      expect(t.scoreIds()).toHaveLength(1);
    });

    it("失敗は /login と同じカウンタで数えられ、ロック中は正しいパスワードでも同じ 401", async () => {
      const t = setup();
      const cookie = await t.register("Hanako");
      for (let i = 0; i < 5; i++) {
        expect((await t.withdraw(cookie, { password: "wrong-password!" })).status).toBe(401);
      }
      const res = await t.withdraw(cookie);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_credentials" });
      expect((await t.post("/login", { name: "Hanako", password: PW })).status).toBe(401);
      expect(t.hasUser("hanako")).toBe(true);
    });

    it("成功すると失敗の数えが戻る(途中で止まっても、次の要求がロックされない)", async () => {
      let fail = true;
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (fail && cmd instanceof BatchWriteCommand) {
              fail = false;
              return Promise.reject(new Error("boom"));
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 1);
      for (let i = 0; i < 3; i++) await t.withdraw(cookie, { password: "wrong-password!" });
      expect((await getLoginRecord(t.memory, "Hanako"))?.failed_count).toBe(3);
      expect((await t.withdraw(cookie)).status).toBe(500);
      expect((await getLoginRecord(t.memory, "Hanako"))?.failed_count).toBe(0);
    });

    it("本文の検査: 415 / 400 / 413", async () => {
      const t = setup();
      const cookie = await t.register("Hanako");
      const text = await t.app.request("/me", {
        method: "DELETE",
        headers: { "content-type": "text/plain", cookie },
        body: "x",
      });
      expect(text.status).toBe(415);
      expect((await t.withdraw(cookie, "{bad")).status).toBe(400);
      expect((await t.withdraw(cookie, [1])).status).toBe(400);
      expect((await t.withdraw(cookie, {})).status).toBe(400);
      expect((await t.withdraw(cookie, { password: 1 })).status).toBe(400);
      expect((await t.withdraw(cookie, { password: "a".repeat(129) })).status).toBe(400);
      expect((await t.withdraw(cookie, { password: "a".repeat(3000) })).status).toBe(413);
      expect(t.hasUser("hanako")).toBe(true);
    });
  });

  describe("途中失敗と再実行(AC-4)", () => {
    it("scores の削除中に失敗しても users は残り、再実行で完了する", async () => {
      let fail = true;
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (fail && cmd instanceof BatchWriteCommand) {
              fail = false;
              return Promise.reject(new Error("boom"));
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 4);
      const first = await t.withdraw(cookie);
      expect(first.status).toBe(500);
      expect(t.hasUser("hanako")).toBe(true);
      expect(first.headers.get("set-cookie")).toBeNull();
      const second = await t.withdraw(cookie);
      expect(second.status).toBe(204);
      expect(t.hasUser("hanako")).toBe(false);
      expect(t.scoreIds()).toEqual([]);
    });

    it("scores を消したあと users の削除で失敗しても、再実行で完了する", async () => {
      let fail = true;
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (fail && cmd instanceof DeleteCommand) {
              fail = false;
              return Promise.reject(new Error("boom"));
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 2);
      expect((await t.withdraw(cookie)).status).toBe(500);
      expect(t.scoreIds()).toEqual([]);
      expect(t.hasUser("hanako")).toBe(true);
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(t.hasUser("hanako")).toBe(false);
    });

    it("再実行でパスワードの失敗は数えられない(成功後に数えを戻すので、何度でも再実行できる)", async () => {
      let fails = 6;
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (fails > 0 && cmd instanceof BatchWriteCommand) {
              fails--;
              return Promise.reject(new Error("boom"));
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 1);
      for (let i = 0; i < 6; i++) expect((await t.withdraw(cookie)).status).toBe(500);
      expect((await t.withdraw(cookie)).status).toBe(204);
    });

    it("users の削除は user_id が一致するときだけ(競合で別人に代わっていたら消さない)", async () => {
      let swapped = false;
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (!swapped && cmd instanceof DeleteCommand) {
              swapped = true;
              const row = (db as ReturnType<typeof createMemoryDb>).tables
                .get(TABLES.users)!
                .get("hanako")!;
              row["user_id"] = "OTHER";
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(t.hasUser("hanako")).toBe(true);
    });
  });

  describe("容量の範囲で分割して進む(AC-5)", () => {
    function spy() {
      const batches: number[] = [];
      const queries: Array<Record<string, unknown>> = [];
      return {
        batches,
        queries,
        wrap: (db: Db): Db => ({
          send: ((cmd: unknown) => {
            if (cmd instanceof BatchWriteCommand) {
              const reqs = cmd.input.RequestItems![TABLES.scores]!;
              batches.push(reqs.length);
            }
            if (cmd instanceof QueryCommand) queries.push(cmd.input as never);
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      };
    }

    it("多い記録は 10 件ずつに分け、各バッチは本物の上限 25 件以内。バッチの間に待つ", async () => {
      const s = spy();
      const t = setup({ wrap: s.wrap, pageSize: 7 });
      const cookie = await t.register("Hanako");
      await t.register("Taro");
      await t.addScores("Hanako", "U1", 37);
      await t.addScores("Taro", "U2", 20);
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(s.batches).toEqual([10, 10, 10, 7]);
      expect(Math.max(...s.batches)).toBeLessThanOrEqual(25);
      expect(t.sleeps.filter((ms) => ms === WITHDRAW_BATCH_PAUSE_MS)).toHaveLength(3);
      expect(t.scoreIds().filter((id) => id.startsWith("U1-"))).toEqual([]);
      expect(t.scoreIds().filter((id) => id.startsWith("U2-"))).toHaveLength(20);
      // 頁をまたいで読んだ(1 頁 7 件の評価)。log は読まない。
      expect(s.queries.length).toBeGreaterThan(3);
      for (const q of s.queries) {
        expect(String(q["ProjectionExpression"])).not.toContain("log");
      }
    });

    it("1 回の要求の上限を超える記録は 503 で途中まで進み、再送で続きから終わる", async () => {
      const s = spy();
      const t = setup({ wrap: s.wrap });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", WITHDRAW_MAX_BATCHES * 10 + 5);
      const first = await t.withdraw(cookie);
      expect(first.status).toBe(503);
      expect(first.headers.get("retry-after")).toBe("5");
      expect(first.headers.get("set-cookie")).toBeNull();
      expect(t.scoreIds()).toHaveLength(5);
      expect(t.hasUser("hanako")).toBe(true);
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(t.scoreIds()).toEqual([]);
    });

    it("上限ちょうどの件数は 1 回で終わる", async () => {
      const t = setup();
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", WITHDRAW_MAX_BATCHES * 10);
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(t.scoreIds()).toEqual([]);
    });

    it("UnprocessedItems は同じバッチだけを間を空けて再試行する", async () => {
      let first = true;
      const t = setup({
        wrap: (db) => ({
          send: (async (cmd: unknown) => {
            if (cmd instanceof BatchWriteCommand && first) {
              first = false;
              const reqs = cmd.input.RequestItems![TABLES.scores]!;
              await db.send(
                new BatchWriteCommand({ RequestItems: { [TABLES.scores]: reqs.slice(0, 1) } }),
              );
              return { UnprocessedItems: { [TABLES.scores]: reqs.slice(1) } };
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 3);
      expect((await t.withdraw(cookie)).status).toBe(204);
      expect(t.scoreIds()).toEqual([]);
      expect(t.sleeps).toEqual([100]);
    });

    it("UnprocessedItems が尽きない(容量不足が続く)と 503 で、users は残る", async () => {
      const t = setup({
        wrap: (db) => ({
          send: (async (cmd: unknown) => {
            if (cmd instanceof BatchWriteCommand) {
              return { UnprocessedItems: cmd.input.RequestItems };
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 2);
      const res = await t.withdraw(cookie);
      expect(res.status).toBe(503);
      expect(t.sleeps).toEqual([100, 200, 400, 800]);
      expect(t.hasUser("hanako")).toBe(true);
      expect(t.scoreIds()).toHaveLength(2);
    });

    it("容量超過の例外も 503 + Retry-After", async () => {
      const t = setup({
        wrap: (db) => ({
          send: ((cmd: unknown) => {
            if (cmd instanceof BatchWriteCommand) {
              const e = new Error("slow down");
              e.name = "ProvisionedThroughputExceededException";
              return Promise.reject(e);
            }
            return db.send(cmd as never);
          }) as Db["send"],
        }),
      });
      const cookie = await t.register("Hanako");
      await t.addScores("Hanako", "U1", 1);
      const res = await t.withdraw(cookie);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("5");
    });
  });

  it("ログに出るのは user_id と件数・理由コードだけ(パスワード・名前・トークンは出ない)", async () => {
    const t = setup();
    const cookie = await t.register("Hanako");
    await t.addScores("Hanako", "U1", 1);
    await t.withdraw(cookie, { password: "wrong-password!" });
    await t.withdraw(cookie);
    const all = t.lines.join("\n");
    expect(all).toContain('"event":"withdrawn"');
    expect(all).toContain('"scores_deleted":1');
    expect(all).toContain('"event":"withdraw_rejected"');
    for (const secret of [PW, "wrong-password!", "Hanako", "hanako", cookie.split("=")[1]!]) {
      expect(all).not.toContain(secret);
    }
  });
});
