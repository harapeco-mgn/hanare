import { describe, expect, it } from "vitest";
import { createDb, isConditionalCheckFailed } from "./client";
import { CAPACITY, FREE_TIER_CAPACITY, totalCapacity } from "./config";
import { createMemoryDb } from "./memory";
import { makeRankKey } from "./rank-key";
import { boardName, getScore, listRanking, putScore } from "./scores";
import { SessionNotPlayableError, createSession, getSession, markSubmitted } from "./sessions";
import {
  NameTakenError,
  createUser,
  getUserByName,
  isLocked,
  recordLoginFailure,
  resetLoginFailures,
  toNameKey,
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
    await markSubmitted(db, "s1", 10);
    expect((await getSession(db, "s1"))?.status).toBe("submitted");
    await expect(markSubmitted(db, "s1", 11)).rejects.toBeInstanceOf(SessionNotPlayableError);
  });

  it("同時に 2 回送っても片方だけ通る", async () => {
    const db = createMemoryDb();
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    const results = await Promise.allSettled([
      markSubmitted(db, "s1", 1),
      markSubmitted(db, "s1", 1),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("存在しない・期限切れのセッションは送れない", async () => {
    const db = createMemoryDb();
    await expect(markSubmitted(db, "none", 1)).rejects.toBeInstanceOf(SessionNotPlayableError);
    await createSession(db, { sessionId: "s1", seed: 1, ruleVersion: 1, nowSec: 0 });
    await expect(markSubmitted(db, "s1", 86400)).rejects.toBeInstanceOf(SessionNotPlayableError);
  });

  it("条件の失敗以外のエラーはそのまま投げる", async () => {
    const broken = { send: async () => Promise.reject(new Error("boom")) };
    await expect(markSubmitted(broken, "s1", 1)).rejects.toThrow("boom");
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

describe("scores", () => {
  const base = {
    board: boardName("score_attack", 1),
    userId: "u1",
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
});

describe("users", () => {
  const input = {
    userId: "u1",
    displayName: "Hanako",
    passwordHash: "ph",
    recoveryHash: "rh",
    createdAt: new Date(0),
  };

  it("書いて読むと同じ値。名前は大文字小文字・全角半角をそろえて引く", async () => {
    const db = createMemoryDb();
    const written = await createUser(db, input);
    expect(written.name_key).toBe("hanako");
    expect(await getUserByName(db, "ＨＡＮＡＫＯ")).toEqual(written);
    expect(await getUserByName(db, "nobody")).toBeUndefined();
    expect(toNameKey("Ｈａｎａ")).toBe("hana");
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
  });

  it("失敗が 5 回でロック、リセットで解除", async () => {
    const db = createMemoryDb();
    await createUser(db, input);
    for (let i = 1; i <= 4; i++) {
      expect(await recordLoginFailure(db, "hanako", 1000)).toEqual({
        failedCount: i,
        locked: false,
      });
    }
    expect(await recordLoginFailure(db, "hanako", 1000)).toEqual({ failedCount: 5, locked: true });
    const locked = (await getUserByName(db, "hanako"))!;
    expect(locked.locked_until).toBe(1000 + 900);
    expect(isLocked(locked, 1500)).toBe(true);
    expect(isLocked(locked, 1900)).toBe(false);
    await resetLoginFailures(db, "hanako");
    expect(await getUserByName(db, "hanako")).toMatchObject({ failed_count: 0, locked_until: 0 });
  });

  it("いない名前の失敗は数えない", async () => {
    await expect(recordLoginFailure(createMemoryDb(), "ghost", 0)).rejects.toSatisfy(
      isConditionalCheckFailed,
    );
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
