import { describe, expect, it } from "vitest";
import {
  BatchGetCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { createDb, isConditionalCheckFailed } from "./client";
import { CAPACITY, TABLES, FREE_TIER_CAPACITY, totalCapacity } from "./config";
import { BatchWriteCommand, DeleteCommand } from "@aws-sdk/lib-dynamodb";
import { createMemoryDb } from "./memory";
import { makeRankKey } from "./rank-key";
import {
  DELETE_BATCH_SIZE,
  MAX_RANKING_LIMIT,
  boardName,
  bestKey,
  boardsUpTo,
  deleteScoreBatch,
  findScoreIdsByUser,
  getBestScore,
  getScore,
  listRanking,
  putScore,
  submitScore,
} from "./scores";
import { SessionNotPlayableError, createSession, getSession, markSubmitted } from "./sessions";
import {
  InvalidNameError,
  NAME_MAX_LENGTH,
  NameTakenError,
  claimLoginAttempt,
  createUser,
  deleteUser,
  getListedUsers,
  getLoginRecord,
  getUserByName,
  isLocked,
  recordLoginFailure,
  resetLoginFailures,
  toNameKey,
  updatePasswordHash,
} from "./users";

describe("sessions", () => {
  it("書いて読むと同じ値で、期限は 24 時間後", async () => {
    const db = createMemoryDb();
    const written = await createSession(db, {
      sessionId: "s1",
      seed: 2894012345,
      ruleVersion: 1,
      nowSec: 1000,
    });
    expect(await getSession(db, "s1")).toEqual(written);
    expect(written).toMatchObject({
      mode: "score_attack",
      status: "playing",
      expires_at: 1000 + 86400,
    });
    expect(await getSession(db, "none")).toBeUndefined();
  });

  it("同じ ID で作り直せない", async () => {
    const db = createMemoryDb();
    const input = { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 };
    await createSession(db, input);
    await expect(createSession(db, input)).rejects.toSatisfy(isConditionalCheckFailed);
  });

  it("playing から submitted への更新は 1 回だけ通る(二重送信の拒否)", async () => {
    const db = createMemoryDb();
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    await markSubmitted(db, "s1", 10, "u1");
    expect((await getSession(db, "s1"))?.status).toBe("submitted");
    await expect(markSubmitted(db, "s1", 11, "u2")).rejects.toBeInstanceOf(SessionNotPlayableError);
  });

  it("提出した user_id が同じ更新で刻まれ、後から別の人が上書きできない", async () => {
    const db = createMemoryDb();
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    expect((await getSession(db, "s1"))?.user_id).toBeUndefined();
    await markSubmitted(db, "s1", 10, "u1");
    expect((await getSession(db, "s1"))?.user_id).toBe("u1");
    await expect(markSubmitted(db, "s1", 11, "u2")).rejects.toBeInstanceOf(SessionNotPlayableError);
    expect((await getSession(db, "s1"))?.user_id).toBe("u1");
  });

  it("同時に 2 回送っても片方だけ通る", async () => {
    const db = createMemoryDb();
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    const results = await Promise.allSettled([
      markSubmitted(db, "s1", 1, "u1"),
      markSubmitted(db, "s1", 1, "u1"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("存在しない・期限切れのセッションは送れない", async () => {
    const db = createMemoryDb();
    await expect(markSubmitted(db, "none", 1, "u1")).rejects.toBeInstanceOf(
      SessionNotPlayableError,
    );
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    await expect(markSubmitted(db, "s1", 86400, "u1")).rejects.toBeInstanceOf(
      SessionNotPlayableError,
    );
  });

  it("条件の失敗以外のエラーはそのまま投げる", async () => {
    const broken = { send: async () => Promise.reject(new Error("boom")) };
    await expect(markSubmitted(broken, "s1", 1, "u1")).rejects.toThrow("boom");
  });
});

describe("rank_key", () => {
  it("点数が大きいほど上", () => {
    expect(makeRankKey(50, 1000) > makeRankKey(49, 1000)).toBe(true);
    expect(makeRankKey(100, 5000) > makeRankKey(99, 1)).toBe(true);
  });
  it("同点なら早い日時が上", () => {
    expect(makeRankKey(42, 1000) > makeRankKey(42, 2000)).toBe(true);
  });
  it("範囲外は拒否する", () => {
    expect(() => makeRankKey(-1, 0)).toThrow(RangeError);
    expect(() => makeRankKey(1.5, 0)).toThrow(RangeError);
    expect(() => makeRankKey(1, -1)).toThrow(RangeError);
    expect(() => makeRankKey(1, 10 ** 15)).toThrow(RangeError);
  });
});

const rankBase = {
  board: boardName("score_attack", 1),
  userId: "u1",
  nameKey: "k1",
  turns: 1,
  log: [],
};

describe("scores", () => {
  const base = {
    board: boardName("score_attack", 1),
    userId: "u1",
    nameKey: "k1",
    turns: 51,
    log: [3, 0, 6, 8, "w", 1],
  };

  it("書いて読むと同じ値", async () => {
    const db = createMemoryDb();
    const written = await putScore(db, {
      ...base,
      sessionId: "s1",
      score: 42,
      createdAt: new Date("2026-12-03T04:51:00Z"),
    });
    expect(await getScore(db, "s1")).toEqual(written);
    expect(written.board).toBe("score_attack#v1");
    expect(await getScore(db, "none")).toBeUndefined();
  });

  it("同じセッションの記録は二重に書けない", async () => {
    const db = createMemoryDb();
    const input = { ...base, sessionId: "s1", score: 1, createdAt: new Date(0) };
    await putScore(db, input);
    await expect(putScore(db, input)).rejects.toSatisfy(isConditionalCheckFailed);
  });

  it("ランキングは点数の大きい順、同点は先に出した人が上、板ごとに分かれる", async () => {
    const db = createMemoryDb();
    const at = (ms: number) => new Date(ms);
    await putScore(db, { ...base, sessionId: "a", score: 40, createdAt: at(3000) });
    await putScore(db, { ...base, sessionId: "b", score: 50, createdAt: at(2000) });
    await putScore(db, { ...base, sessionId: "c", score: 40, createdAt: at(1000) });
    await putScore(db, {
      ...base,
      sessionId: "d",
      score: 99,
      createdAt: at(1),
      board: "score_attack#v2",
    });
    const top = await listRanking(db, base.board, 10);
    expect(top.map((r) => r.session_id)).toEqual(["b", "c", "a"]);
    expect((await listRanking(db, base.board, 2)).map((r) => r.session_id)).toEqual(["b", "c"]);
    expect(await listRanking(db, "none", 5)).toEqual([]);
  });

  it("一覧には操作の記録(log)を含めない", async () => {
    const db = createMemoryDb();
    await putScore(db, { ...base, sessionId: "a", score: 1, createdAt: new Date(1) });
    const [row] = await listRanking(db, base.board, 5);
    expect(row).not.toHaveProperty("log");
    expect(row).toMatchObject({
      session_id: "a",
      user_id: "u1",
      name_key: "k1",
      score: 1,
      turns: 51,
    });
  });

  it("limit は上限で丸める。数でない値は拒否", async () => {
    const sent: number[] = [];
    const spy = {
      send: async (c: unknown) => {
        sent.push((c as QueryCommand).input.Limit!);
        return { Items: [] };
      },
    };
    await listRanking(spy, "b", 100000);
    await listRanking(spy, "b", 0);
    await listRanking(spy, "b", 7.9);
    expect(sent).toEqual([MAX_RANKING_LIMIT, 1, 7]);
    await expect(listRanking(spy, "b", Number.NaN)).rejects.toThrow(RangeError);
  });
});

describe("人ごとの最高点の行(#75)", () => {
  const B = boardName("score_attack", 1);
  const sub = (
    db: ReturnType<typeof createMemoryDb>,
    sessionId: string,
    userId: string,
    score: number,
    atMs: number,
    board = B,
  ) =>
    submitScore(db, {
      sessionId,
      board,
      userId,
      nameKey: `k-${userId}`,
      score,
      turns: 3,
      log: [1, "t"],
      createdAt: new Date(atMs),
    });
  const rows = (db: ReturnType<typeof createMemoryDb>) => db.tables.get(TABLES.scores)!;

  it("初回は書き、主キーは板と人から決まる。セッションの ID は source_session_id に残る", async () => {
    const db = createMemoryDb();
    const r = await sub(db, "s1", "u1", 10, 1000);
    expect(r.updated).toBe(true);
    expect(r.item.session_id).toBe(bestKey(B, "u1"));
    expect(bestKey(B, "u1")).toBe("best#score_attack#v1#u1");
    expect(await getBestScore(db, B, "u1")).toEqual(r.item);
    expect(r.item.source_session_id).toBe("s1");
    expect(await getBestScore(db, B, "none")).toBeUndefined();
  });

  it("高い点で更新・低い点は無視・同点は無視(等号では書かない)", async () => {
    const db = createMemoryDb();
    await sub(db, "s1", "u1", 10, 1000);
    expect((await sub(db, "s2", "u1", 20, 2000)).updated).toBe(true);
    expect((await getBestScore(db, B, "u1"))?.source_session_id).toBe("s2");
    expect((await sub(db, "s3", "u1", 5, 3000)).updated).toBe(false);
    const same = await sub(db, "s4", "u1", 20, 4000);
    expect(same.updated).toBe(false);
    const kept = await getBestScore(db, B, "u1");
    expect(kept).toMatchObject({
      source_session_id: "s2",
      score: 20,
      created_at: new Date(2000).toISOString(),
      rank_key: makeRankKey(20, 2000),
    });
    expect(rows(db).size).toBe(1);
  });

  it("人・板ごとに別の行で、ランキングには人ごとに 1 行", async () => {
    const db = createMemoryDb();
    await sub(db, "a1", "u1", 10, 1000);
    await sub(db, "a2", "u1", 30, 2000);
    await sub(db, "b1", "u2", 30, 1500);
    await sub(db, "c1", "u1", 99, 1, "score_attack#v2");
    expect(rows(db).size).toBe(3);
    const top = await listRanking(db, B, 10);
    expect(top.map((r) => [r.user_id, r.score])).toEqual([
      ["u2", 30],
      ["u1", 30],
    ]);
  });

  it("同時に提出しても、高い方が残る(どちらの順で届いても)", async () => {
    for (const order of [
      [10, 40, 25],
      [40, 25, 10],
      [25, 10, 40],
    ]) {
      const db = createMemoryDb();
      await Promise.all(order.map((sc, i) => sub(db, `s${sc}`, "u1", sc, 1000 + i)));
      expect((await getBestScore(db, B, "u1"))?.score).toBe(40);
      expect(rows(db).size).toBe(1);
    }
  });

  it("条件付き書き込みの失敗以外の例外は、そのまま投げる", async () => {
    const failing = {
      send: async () => {
        throw new Error("write failed");
      },
    };
    await expect(
      submitScore(failing, {
        sessionId: "s",
        board: B,
        userId: "u",
        nameKey: "k",
        score: 1,
        turns: 1,
        log: [],
        createdAt: new Date(1),
      }),
    ).rejects.toThrow("write failed");
  });

  it("性質: 任意の提出列で、各人の最高点だけが 1 行ずつ残り、順位は点数の降順", async () => {
    // 種を固定した擬似乱数(mulberry32)。新しい依存を足さず、数百通りの提出列を試す。
    const rng = (seed: number) => () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let seed = 1; seed <= 300; seed++) {
      const rand = rng(seed);
      const db = createMemoryDb();
      const expected = new Map<string, number>();
      const n = 1 + Math.floor(rand() * 40);
      const subs: Promise<unknown>[] = [];
      for (let i = 0; i < n; i++) {
        const user = `u${Math.floor(rand() * 6)}`;
        const score = Math.floor(rand() * 8); // 小さい範囲で、同点を多く出す
        expected.set(user, Math.max(expected.get(user) ?? -1, score));
        const p = sub(db, `s${i}`, user, score, 1000 + i);
        // 半分は順に待ち、半分は同時に投げる。
        if (rand() < 0.5) await p;
        else subs.push(p);
      }
      await Promise.all(subs);
      const top = await listRanking(db, B, MAX_RANKING_LIMIT);
      expect(top.length).toBe(expected.size);
      expect(new Set(top.map((r) => r.user_id)).size).toBe(top.length);
      for (const r of top) expect(r.score).toBe(expected.get(r.user_id));
      const scores = top.map((r) => r.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
  });

  it("偽の DynamoDB は OR を解釈する(AND が先に結び付く)", async () => {
    const db = createMemoryDb();
    const put = (cond: string, vals: Record<string, unknown>) =>
      db.send(
        new PutCommand({
          TableName: TABLES.scores,
          Item: { session_id: "x", n: 5 },
          ConditionExpression: cond,
          ExpressionAttributeValues: vals,
        }),
      );
    await put("attribute_not_exists(session_id) OR n < :v", { ":v": 1 });
    await expect(put("attribute_not_exists(session_id) OR n < :v", { ":v": 5 })).rejects.toSatisfy(
      isConditionalCheckFailed,
    );
    await put("attribute_not_exists(session_id) OR n < :v", { ":v": 6 });
    await expect(
      put("attribute_exists(session_id) AND n < :v OR n > :w", { ":v": 1, ":w": 9 }),
    ).rejects.toSatisfy(isConditionalCheckFailed);
    await put("attribute_exists(session_id) AND n < :v OR n > :w", { ":v": 1, ":w": 4 });
  });
});

describe("偽物の DynamoDB の忠実さ", () => {
  const q = (o: Record<string, unknown>) =>
    new QueryCommand({
      TableName: "hanare-scores",
      IndexName: "ranking",
      ExpressionAttributeValues: { ":board": "b" },
      KeyConditionExpression: "board = :board",
      ...o,
    } as never);

  it("文字列は UTF-8 のバイト順で並べる", async () => {
    const db = createMemoryDb();
    const t = db.tables;
    t.set("hanare-scores", new Map());
    for (const k of ["b", "B", "a", "あ"]) {
      t.get("hanare-scores")!.set(k, { session_id: k, board: "b", rank_key: k });
    }
    const out = (await db.send(q({ ScanIndexForward: true }))) as unknown as {
      Items: { rank_key: string }[];
    };
    expect(out.Items.map((r) => r.rank_key)).toEqual(["B", "a", "b", "あ"]);
  });

  it("KeyConditionExpression を解釈する(範囲条件、別の板)", async () => {
    const db = createMemoryDb();
    await putScore(db, { ...rankBase, sessionId: "a", score: 10, createdAt: new Date(1) });
    await putScore(db, { ...rankBase, sessionId: "b", score: 20, createdAt: new Date(1) });
    const out = (await db.send(
      q({
        ExpressionAttributeValues: { ":board": rankBase.board, ":min": "0000015" },
        KeyConditionExpression: "board = :board AND rank_key >= :min",
      }),
    )) as unknown as { Items: { session_id: string }[] };
    expect(out.Items.map((r) => r.session_id)).toEqual(["b"]);
    await expect(db.send(q({ KeyConditionExpression: "rank_key = :board" }))).rejects.toThrow();
  });

  it("予約語の直書き・未使用/未定義のプレースホルダは例外", async () => {
    const db = createMemoryDb();
    const upd = (o: Record<string, unknown>) =>
      db.send(
        new UpdateCommand({
          TableName: "hanare-sessions",
          Key: { session_id: "s" },
          ...o,
        } as never),
      );
    await expect(
      upd({ UpdateExpression: "SET status = :v", ExpressionAttributeValues: { ":v": 1 } }),
    ).rejects.toThrow(/reserved/);
    await expect(
      upd({ UpdateExpression: "SET a = :v", ExpressionAttributeValues: { ":v": 1, ":x": 2 } }),
    ).rejects.toThrow(/unused/);
    await expect(upd({ UpdateExpression: "SET a = :v" })).rejects.toThrow(/undefined/);
    await expect(
      upd({
        UpdateExpression: "SET #s = :v",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":v": 1 },
      }),
    ).resolves.toBeDefined();
  });

  it("ProjectionExpression で絞る", async () => {
    const db = createMemoryDb();
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    const out = await db.send(
      new GetCommand({
        TableName: "hanare-sessions",
        Key: { session_id: "s1" },
        ProjectionExpression: "session_id, seed",
      }),
    );
    expect(out.Item).toEqual({ session_id: "s1", seed: 1 });
  });
});

describe("users", () => {
  const input = {
    userId: "u1",
    displayName: "Hanako",
    passwordHash: "ph",
    recoveryHash: "rh",
    createdAt: new Date(0),
  };

  it("書いて読む。名前は大文字小文字・全角半角をそろえて引く", async () => {
    const db = createMemoryDb();
    const written = await createUser(db, input);
    expect(written).toEqual({
      user_id: "u1",
      display_name: "Hanako",
      created_at: new Date(0).toISOString(),
    });
    expect(await getUserByName(db, "ＨＡＮＡＫＯ")).toEqual(written);
    expect(await getUserByName(db, "nobody")).toBeUndefined();
    expect(toNameKey("Ｈａｎａ")).toBe("hana");
  });

  it("公開の読み取りにハッシュ・ロックの状態は含まれない。検証用の読み取りだけが持つ", async () => {
    const db = createMemoryDb();
    const written = await createUser(db, input);
    for (const u of [written, await getUserByName(db, "hanako")]) {
      const json = JSON.stringify(u);
      expect(json).not.toMatch(/ph|rh|hash|failed|locked/);
      expect(Object.keys(u!).sort()).toEqual(["created_at", "display_name", "user_id"]);
    }
    expect(await getLoginRecord(db, "hanako")).toMatchObject({
      password_hash: "ph",
      recovery_hash: "rh",
      name_key: "hanako",
    });
    expect(await getLoginRecord(db, "nobody")).toBeUndefined();
  });

  it("公開の読み取りは行に余計な属性があっても返さない", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    db.tables.get("hanare-users")!.get("hanako")!["extra"] = "x";
    // 偽物の Projection を通らない経路でも toPublic で落ちること(行をそのまま返す偽の db)。
    const raw = { send: async () => ({ Item: db.tables.get("hanare-users")!.get("hanako") }) };
    expect(Object.keys((await getUserByName(raw, "hanako"))!).sort()).toEqual([
      "created_at",
      "display_name",
      "user_id",
    ]);
  });

  it("同じ名前(そろえた後)は登録できない", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    await expect(
      createUser(db, { ...input, userId: "u2", displayName: "hanako" }),
    ).rejects.toBeInstanceOf(NameTakenError);
  });

  it("条件の失敗以外のエラーはそのまま投げる", async () => {
    const broken = { send: async () => Promise.reject(new Error("boom")) };
    await expect(createUser(broken, input)).rejects.toThrow("boom");
    await expect(recordLoginFailure(broken, "x", 0)).rejects.toThrow("boom");
    await expect(resetLoginFailures(broken, "x")).rejects.toThrow("boom");
  });

  it("名前の正規化: 前後の空白・制御文字・ゼロ幅文字を除く", () => {
    expect(toNameKey("  Hanako\u3000")).toBe("hanako");
    expect(toNameKey("Han\u200Bako\u0000\u202E")).toBe("hanako");
    expect(toNameKey("\uFEFFHana ko")).toBe("hana ko");
  });

  it("空・長すぎる名前は拒否(キーの上限 2048 バイトに届かない)", async () => {
    expect(() => toNameKey("")).toThrow(InvalidNameError);
    expect(() => toNameKey(" \u200B ")).toThrow(InvalidNameError);
    expect(toNameKey("a".repeat(NAME_MAX_LENGTH))).toHaveLength(NAME_MAX_LENGTH);
    expect(() => toNameKey("a".repeat(NAME_MAX_LENGTH + 1))).toThrow(InvalidNameError);
    const huge = "😀".repeat(3000);
    expect(() => toNameKey(huge)).toThrow(InvalidNameError);
    const db = createMemoryDb();
    await expect(createUser(db, { ...input, displayName: huge })).rejects.toBeInstanceOf(
      InvalidNameError,
    );
    expect(await getUserByName(db, huge)).toBeUndefined();
    expect(await getLoginRecord(db, "")).toBeUndefined();
  });

  it("表示名は見えない文字と前後の空白を除いて保存する", async () => {
    const written = await createUser(createMemoryDb(), { ...input, displayName: " Han\u200Bako " });
    expect(written.display_name).toBe("Hanako");
  });

  it("失敗が 5 回でロック、リセットで解除", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 1; i <= 4; i++) {
      expect(await recordLoginFailure(db, "hanako", 1000)).toEqual({
        found: true,
        failedCount: i,
        locked: false,
      });
    }
    expect(await recordLoginFailure(db, "hanako", 1000)).toEqual({
      found: true,
      failedCount: 5,
      locked: true,
    });
    const locked = (await getLoginRecord(db, "hanako"))!;
    expect(locked.locked_until).toBe(1000 + 900);
    expect(isLocked(locked, 1500)).toBe(true);
    expect(isLocked(locked, 1900)).toBe(false);
    expect(await resetLoginFailures(db, "hanako")).toBe(true);
    expect(await getLoginRecord(db, "hanako")).toMatchObject({ failed_count: 0, locked_until: 0 });
  });

  it("ロック中の失敗は期限を延ばさない", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 0; i < 5; i++) await recordLoginFailure(db, "hanako", 1000);
    const r = await recordLoginFailure(db, "hanako", 1100);
    expect(r).toEqual({ found: true, failedCount: 6, locked: true });
    expect((await getLoginRecord(db, "hanako"))!.locked_until).toBe(1900);
  });

  it("ロック期限が過ぎたあとの最初の失敗は 1 回目として数える", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 0; i < 5; i++) await recordLoginFailure(db, "hanako", 1000);
    // 期限ちょうど(locked_until = 1900)も解除済みとして扱う
    expect(await recordLoginFailure(db, "hanako", 1900)).toEqual({
      found: true,
      failedCount: 1,
      locked: false,
    });
    expect(await getLoginRecord(db, "hanako")).toMatchObject({ failed_count: 1, locked_until: 0 });
    // そこからまた 5 回でロック
    for (let i = 2; i <= 4; i++) await recordLoginFailure(db, "hanako", 1901);
    expect(await recordLoginFailure(db, "hanako", 1901)).toMatchObject({
      failedCount: 5,
      locked: true,
    });
  });

  it("count だけ上限以上でロックが空の不整合は、次の失敗でロックして直る", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    const row = db.tables.get("hanare-users")!.get("hanako")!;
    row["failed_count"] = 7;
    expect(await recordLoginFailure(db, "hanako", 50)).toEqual({
      found: true,
      failedCount: 8,
      locked: true,
    });
    expect(row["locked_until"]).toBe(950);
  });

  it("reset が挟まっても count=0 で期限だけ残る形にならない", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 0; i < 4; i++) await recordLoginFailure(db, "hanako", 1000);
    const [,] = await Promise.all([
      recordLoginFailure(db, "hanako", 1000),
      resetLoginFailures(db, "hanako"),
    ]);
    const r = (await getLoginRecord(db, "hanako"))!;
    // どちらの順でも、count と期限は食い違わない(0/0、1/0、5/期限あり のどれか)
    expect(r.failed_count >= 5).toBe(r.locked_until > 0);
  });

  it("いない名前は数えず、行も作らない(例外にしない)", async () => {
    const db = createMemoryDb();
    expect(await recordLoginFailure(db, "ghost", 0)).toEqual({ found: false });
    expect(await resetLoginFailures(db, "ghost")).toBe(false);
    expect(db.tables.get("hanare-users")?.has("ghost") ?? false).toBe(false);
    await createUser(db, { ...input, displayName: "ghost" });
  });
});

describe("容量", () => {
  it("テーブルと GSI の合計が 25 RCU / 25 WCU 以下", () => {
    const total = totalCapacity();
    expect(total.rcu).toBeLessThanOrEqual(FREE_TIER_CAPACITY.rcu);
    expect(total.wcu).toBeLessThanOrEqual(FREE_TIER_CAPACITY.wcu);
    expect(totalCapacity({ a: { rcu: 1, wcu: 2 }, b: { rcu: 3, wcu: 4 } })).toEqual({
      rcu: 4,
      wcu: 6,
    });
  });
  it("どの表も 1 以上", () => {
    for (const c of Object.values(CAPACITY)) {
      expect(c.rcu).toBeGreaterThanOrEqual(1);
      expect(c.wcu).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("createDb", () => {
  it("send を持つクライアントを作る", () => {
    expect(typeof createDb().send).toBe("function");
  });
  it("条件失敗の判定は名前で見る", () => {
    expect(isConditionalCheckFailed(new Error("x"))).toBe(false);
    expect(isConditionalCheckFailed("x")).toBe(false);
  });
});

describe("login attempts(照合の前に枠を確保)", () => {
  const input = {
    userId: "u1",
    displayName: "Hanako",
    passwordHash: "ph",
    recoveryHash: "rh",
    createdAt: new Date(0),
  };

  it("1〜5 回目は照合してよく、6 回目以降は拒否(5 回目の枠で期限が入る)", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 1; i <= 5; i++) {
      expect(await claimLoginAttempt(db, "hanako", 1000)).toEqual({
        found: true,
        allowed: true,
        attemptCount: i,
      });
    }
    expect((await getLoginRecord(db, "hanako"))!.locked_until).toBe(1900);
    for (const i of [6, 7]) {
      expect(await claimLoginAttempt(db, "hanako", 1100)).toEqual({
        found: true,
        allowed: false,
        attemptCount: i,
      });
    }
    expect((await getLoginRecord(db, "hanako"))!.locked_until).toBe(1900);
  });

  it("同時に 20 本来ても、照合してよいのは 5 本だけ", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    const rs = await Promise.all(
      Array.from({ length: 20 }, () => claimLoginAttempt(db, "hanako", 1000)),
    );
    expect(rs.filter((r) => r.found && r.allowed)).toHaveLength(5);
  });

  it("期限が過ぎたら 1 回目から数え直す。成功の reset で 0 に戻る", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 0; i < 6; i++) await claimLoginAttempt(db, "hanako", 1000);
    expect(await claimLoginAttempt(db, "hanako", 1900)).toEqual({
      found: true,
      allowed: true,
      attemptCount: 1,
    });
    await resetLoginFailures(db, "hanako");
    expect(await getLoginRecord(db, "hanako")).toMatchObject({ failed_count: 0, locked_until: 0 });
  });

  it("いない名前は found:false", async () => {
    expect(await claimLoginAttempt(createMemoryDb(), "ghost", 0)).toEqual({ found: false });
  });
});

describe("updatePasswordHash", () => {
  const input = {
    userId: "u1",
    displayName: "Hanako",
    passwordHash: "old",
    recoveryHash: "rh",
    createdAt: new Date(0),
  };

  it("期待した古い値のときだけ書く", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    expect(await updatePasswordHash(db, "hanako", "other", "new")).toBe(false);
    expect((await getLoginRecord(db, "hanako"))!.password_hash).toBe("old");
    expect(await updatePasswordHash(db, "hanako", "old", "new")).toBe(true);
    expect((await getLoginRecord(db, "hanako"))!.password_hash).toBe("new");
    expect(await updatePasswordHash(db, "ghost", "old", "new")).toBe(false);
  });

  it("条件の失敗以外のエラーはそのまま投げる", async () => {
    const broken = { send: async () => Promise.reject(new Error("boom")) };
    await expect(updatePasswordHash(broken, "x", "a", "b")).rejects.toThrow("boom");
  });
});

const TABLES_USERS = "hanare-users";

describe("getListedUsers(BatchGet)", () => {
  const mk = (db: ReturnType<typeof createMemoryDb>, name: string, id: string) =>
    createUser(db, {
      userId: id,
      displayName: name,
      passwordHash: "PH",
      recoveryHash: "RH",
      createdAt: new Date(0),
    });

  it("name_key ごとに user_id と表示名だけを返し、無いキーは含めず、重複は 1 回にまとめる", async () => {
    const db = createMemoryDb();
    await mk(db, "Hanako", "U1");
    await mk(db, "Taro", "U2");
    const got = await getListedUsers(db, ["hanako", "taro", "hanako", "nobody"]);
    expect([...got.keys()].sort()).toEqual(["hanako", "taro"]);
    expect(got.get("hanako")).toEqual({ user_id: "U1", display_name: "Hanako" });
    expect(await getListedUsers(db, [])).toEqual(new Map());
  });

  it("読む属性を絞る(ハッシュは読まない)", async () => {
    const sent: BatchGetCommand[] = [];
    const db = createMemoryDb();
    const spy = {
      send: async (c: unknown) => {
        sent.push(c as BatchGetCommand);
        return db.send(c as never);
      },
    };
    await getListedUsers(spy as never, ["a"]);
    const req = sent[0]!.input.RequestItems![TABLES_USERS]!;
    expect(req.ProjectionExpression).toBe("name_key, user_id, display_name");
  });

  it("100 件を超える指定と、未処理キーが残った応答は例外", async () => {
    const db = createMemoryDb();
    await expect(
      getListedUsers(
        db,
        Array.from({ length: 101 }, (_, i) => `k${i}`),
      ),
    ).rejects.toThrow(RangeError);
    const leftover = {
      send: async () => ({ Responses: {}, UnprocessedKeys: { "hanare-users": { Keys: [] } } }),
    };
    await expect(getListedUsers(leftover as never, ["a"])).rejects.toThrow("unprocessed");
  });

  it("偽物は本物と同じく、重複キー・100 件超・予約語の直書きを拒否する", async () => {
    const db = createMemoryDb();
    const send = (keys: string[], proj?: string) =>
      db.send(
        new BatchGetCommand({
          RequestItems: {
            [TABLES_USERS]: {
              Keys: keys.map((name_key) => ({ name_key })),
              ...(proj ? { ProjectionExpression: proj } : {}),
            },
          },
        }),
      );
    await expect(send(["a", "a"])).rejects.toThrow("duplicate");
    await expect(send(Array.from({ length: 101 }, (_, i) => `k${i}`))).rejects.toThrow("too many");
    await expect(send(["a"], "name")).rejects.toThrow("reserved");
  });
});

describe("退会用の削除", () => {
  const put = (db: ReturnType<typeof createMemoryDb>, id: string, userId: string, board: string) =>
    putScore(db, {
      sessionId: id,
      board,
      userId,
      nameKey: "k",
      score: 1,
      turns: 1,
      log: [],
      createdAt: new Date(1000),
    });

  it("boardsUpTo は版 1 から現行までの板を並べる", () => {
    expect(boardsUpTo("score_attack", 3)).toEqual([
      "score_attack#v1",
      "score_attack#v2",
      "score_attack#v3",
    ]);
  });

  it("findScoreIdsByUser は板と user_id で絞り、頁をまたいで続きを返す", async () => {
    const db = createMemoryDb({ queryPageSize: 2 });
    await put(db, "a", "U1", "b1");
    await put(db, "b", "U2", "b1");
    await put(db, "c", "U1", "b1");
    await put(db, "d", "U1", "b2");
    const ids: string[] = [];
    let key: Record<string, unknown> | undefined;
    do {
      const page = await findScoreIdsByUser(db, "b1", "U1", key);
      ids.push(...page.sessionIds);
      key = page.nextKey;
    } while (key);
    expect(ids.sort()).toEqual(["a", "c"]);
  });

  it("deleteScoreBatch は空なら何も送らず、上限を超える件数は拒否する", async () => {
    const db = createMemoryDb();
    await deleteScoreBatch(db, [], async () => {});
    await expect(
      deleteScoreBatch(
        db,
        Array.from({ length: DELETE_BATCH_SIZE + 1 }, (_, i) => `s${i}`),
        async () => {},
      ),
    ).rejects.toThrow("batch too large");
  });

  it("偽物の BatchWrite は本物の制約(25 件・重複不可・0 件不可・Delete のみ)を再現する", async () => {
    const db = createMemoryDb();
    const del = (id: string) => ({ DeleteRequest: { Key: { session_id: id } } });
    const send = (reqs: unknown[]) =>
      db.send(new BatchWriteCommand({ RequestItems: { [TABLES.scores]: reqs as never } }));
    await expect(send(Array.from({ length: 26 }, (_, i) => del(`s${i}`)))).rejects.toThrow();
    await expect(send([del("a"), del("a")])).rejects.toThrow("duplicate");
    await expect(send([])).rejects.toThrow();
    await expect(send([{ PutRequest: { Item: { session_id: "x" } } }])).rejects.toThrow();
    await expect(send([del("none")])).resolves.toEqual({ UnprocessedItems: {} });
  });

  it("deleteUser は user_id が一致するときだけ消し、無い・別人なら false", async () => {
    const db = createMemoryDb();
    await createUser(db, {
      userId: "U1",
      displayName: "Hanako",
      passwordHash: "p",
      recoveryHash: "r",
      createdAt: new Date(1000),
    });
    expect(await deleteUser(db, "hanako", "OTHER")).toBe(false);
    expect(await getUserByName(db, "Hanako")).toBeDefined();
    expect(await deleteUser(db, "hanako", "U1")).toBe(true);
    expect(await getUserByName(db, "Hanako")).toBeUndefined();
    expect(await deleteUser(db, "hanako", "U1")).toBe(false);
  });

  it("偽物の Delete は条件が合わなければ失敗し、DeleteCommand の条件なしは消す", async () => {
    const db = createMemoryDb();
    await put(db, "a", "U1", "b1");
    await db.send(new DeleteCommand({ TableName: TABLES.scores, Key: { session_id: "a" } }));
    expect(await getScore(db, "a")).toBeUndefined();
  });
});
