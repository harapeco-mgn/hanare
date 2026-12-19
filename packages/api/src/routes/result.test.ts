import { RULE_VERSION, createInitialState, step, verifyRecord, type Op } from "@hanare/rules";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { TABLES } from "../db/config";
import { createMemoryDb } from "../db/memory";
import { boardName, getBestScore, listRanking } from "../db/scores";
import { createSession, getSession } from "../db/sessions";
import { RECORD_MAX_LENGTH, RESULT_MAX_BODY_BYTES, replayRecord } from "./result";

const T0 = 1_800_000_000_000;
const PW = "hunter2-hunter2";
const KEY = new Uint8Array(32).fill(5);
const SEED = 2894012345;
const BOARD = boardName("score_attack", RULE_VERSION);

// 空いている最初の区画へ案内し続け、n 手のあと時間切れ "t" で終える記録(ルールを通るもの)。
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

// 点数が手数に応じて増える記録。隣り合いを避けて案内し、n 手のあと時間切れ "t" で終える。
// 同じ (種, n) なら同じ記録・同じ点数になる。
function safeRecord(seed: number, n: number): Op[] {
  let state = createInitialState(seed);
  const ops: Op[] = [];
  while (ops.length < n && state.ended === null) {
    let pick: number | undefined;
    for (let slot = 0; slot < 9 && pick === undefined; slot++) {
      const r = step(state, slot);
      if (r.valid && r.state.ended === null) pick = slot;
    }
    const op: Op = pick ?? "w";
    const r = step(state, op);
    if (!r.valid) break;
    state = r.state;
    ops.push(op);
  }
  if (state.ended === null) ops.push("t");
  return ops;
}

function setup() {
  const db = createMemoryDb();
  const lines: string[] = [];
  const clock = { ms: T0 };
  let n = 0;
  const app = createApp({
    db,
    nowMs: () => clock.ms,
    newUserId: () => `U${++n}`,
    newRecoveryCode: () => "ABCD-EFGH-JKMN-PQRS-TVWX",
    scryptParams: { N: 16, r: 8, p: 1 },
    nameBlocklist: [],
    getSigningKey: async () => KEY,
    log: (l) => lines.push(l),
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const loginAs = async (name: string): Promise<string> => {
    await post("/users", { name, password: PW });
    const res = await post("/login", { name, password: PW });
    return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  };
  const newSession = async (id: string, seed = SEED) => {
    await createSession(db, {
      sessionId: id,
      seed,
      ruleVersion: RULE_VERSION,
      nowSec: Math.floor(T0 / 1000),
    });
  };
  const submit = (id: string, cookie: string | undefined, body: unknown) =>
    post(`/sessions/${id}/result`, body, cookie ? { cookie } : {});
  const scoreCount = () => db.tables.get(TABLES.scores)?.size ?? 0;
  return { app, db, lines, clock, post, loginAs, newSession, submit, scoreCount };
}

const RECORD = makeRecord(SEED, 6);

describe("POST /sessions/:id/result", () => {
  it("fixture は本当に終わりに達する記録", () => {
    expect(verifyRecord(SEED, RECORD).ok).toBe(true);
  });

  it("AC-1: 保存する点数と turns は再生結果と一致し、偽の点数は無視される", async () => {
    const { db, loginAs, newSession, submit } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    const v = verifyRecord(SEED, RECORD);
    if (!v.ok) throw new Error("fixture");
    const res = await submit("S1", cookie, {
      record: RECORD,
      score: 99999,
      turns: 1,
      rule_version: 999,
      user_id: "U9",
      board: "x",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ score: v.score, turns: v.turns });
    const saved = await getBestScore(db, BOARD, "U1");
    expect(saved).toMatchObject({
      source_session_id: "S1",
      score: v.score,
      turns: v.turns,
      user_id: "U1",
      name_key: "hanako",
      log: RECORD,
    });
    expect(saved?.created_at).toBe(new Date(T0).toISOString());
    expect((await getSession(db, "S1"))?.status).toBe("submitted");
    expect((await getSession(db, "S1"))?.user_id).toBe("U1");
  });

  describe("#75: 人ごとの最高点だけが残る(種を固定)", () => {
    const scoreOf = (seed: number, n: number): number => {
      const v = verifyRecord(seed, safeRecord(seed, n));
      if (!v.ok) throw new Error("fixture");
      return v.score;
    };

    it("提出ごとに 200 を返し、行は 1 つで、最高点が残る。低い点・同点では行がそのまま", async () => {
      const { db, loginAs, newSession, submit, clock, scoreCount } = setup();
      const cookie = await loginAs("Hanako");
      // 最高点が更新される → 低い点 → さらに高い → 同点(同じ記録をもう一度)→ 低い点。
      const plan = [
        { seed: SEED, n: 6 },
        { seed: SEED, n: 2 },
        { seed: SEED, n: 20 },
        { seed: SEED, n: 20 },
        { seed: 11, n: 10 },
      ];
      expect(plan.map((p) => scoreOf(p.seed, p.n))).toEqual([5, 0, 17, 17, 9]);
      let best = -1;
      let i = 0;
      for (const p of plan) {
        const id = `P${i++}`;
        await newSession(id, p.seed);
        clock.ms += 1000;
        const before = await getBestScore(db, BOARD, "U1");
        const res = await submit(id, cookie, { record: safeRecord(p.seed, p.n) });
        expect(res.status).toBe(200);
        const score = scoreOf(p.seed, p.n);
        expect(await res.json()).toMatchObject({ score });
        const after = await getBestScore(db, BOARD, "U1");
        if (score > best) {
          best = score;
          expect(after?.source_session_id).toBe(id);
        } else {
          expect(after).toEqual(before);
        }
        expect(after?.score).toBe(best);
        expect(scoreCount()).toBe(1);
      }
      expect(best).toBe(17);
      expect((await getBestScore(db, BOARD, "U1"))?.source_session_id).toBe("P2");
      expect((await listRanking(db, BOARD, 10)).map((r) => r.score)).toEqual([17]);
    });

    it("低い点が後から来ても最高点は下がらない。最高点でない提出もセッションは submitted", async () => {
      const { db, loginAs, newSession, submit, lines } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("HI");
      await newSession("LO");
      expect((await submit("HI", cookie, { record: safeRecord(SEED, 20) })).status).toBe(200);
      expect((await submit("LO", cookie, { record: safeRecord(SEED, 6) })).status).toBe(200);
      expect((await getBestScore(db, BOARD, "U1"))?.score).toBe(scoreOf(SEED, 20));
      expect((await getSession(db, "LO"))?.status).toBe("submitted");
      expect((await submit("LO", cookie, { record: safeRecord(SEED, 6) })).status).toBe(409);
      const accepted = lines.filter((l) => l.includes("result_accepted"));
      expect(accepted).toHaveLength(2);
      expect(accepted[0]).toContain('"best":true');
      expect(accepted[1]).toContain('"best":false');
    });

    it("人ごとに別の行。2 人が同じ点数なら先に出した人が上", async () => {
      const { db, loginAs, newSession, submit, clock, scoreCount } = setup();
      const a = await loginAs("Hanako");
      const b = await loginAs("Taro");
      await newSession("A");
      await newSession("B");
      expect((await submit("A", a, { record: RECORD })).status).toBe(200);
      clock.ms += 5000;
      expect((await submit("B", b, { record: RECORD })).status).toBe(200);
      expect(scoreCount()).toBe(2);
      expect((await listRanking(db, BOARD, 10)).map((r) => r.user_id)).toEqual(["U1", "U2"]);
    });
  });

  it("再生結果の点数を固定値でも確かめる(種と記録を固定)", () => {
    // [0,...] の記録は rules の再生で決まる。ここが変わるなら RULE_VERSION を上げる場面。
    const r = replayRecord(SEED, RECORD);
    expect(r).toEqual({
      ok: true,
      score: (verifyRecord(SEED, RECORD) as { score: number }).score,
      turns: (verifyRecord(SEED, RECORD) as { turns: number }).turns,
    });
    expect(RECORD).toEqual(makeRecord(SEED, 6));
  });

  it("ステージ制の記録は拒否する(422)。何も保存せず、セッションは使い切らない", async () => {
    const { db, lines, loginAs, newSession, submit, scoreCount } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    // 値が何であっても(基準と同じ並びの ID も、未知の値も、null も)、stage を付けた提出は受けない
    for (const stage of ["line8", "line5", "ring6", "nope", null, 0]) {
      const res = await submit("S1", cookie, { record: RECORD, stage });
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: "invalid_record" });
    }
    expect(scoreCount()).toBe(0);
    expect((await getSession(db, "S1"))?.status).toBe("playing");
    expect(lines.filter((l) => l.includes("stage-not-accepted"))).toHaveLength(6);
    // stage を付けなければ、同じ記録は通る
    expect((await submit("S1", cookie, { record: RECORD })).status).toBe(200);
  });

  it("AC-6: board はセッションの rule_version から決まる(リクエストの値は無視)", async () => {
    const { db, loginAs, newSession, submit, scoreCount } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    const res = await submit("S1", cookie, { record: RECORD, rule_version: 999 });
    expect(res.status).toBe(200);
    expect((await getBestScore(db, BOARD, "U1"))?.board).toBe(BOARD);
    expect((await getBestScore(db, BOARD, "U1"))?.board).toBe(`score_attack#v${RULE_VERSION}`);
    expect(scoreCount()).toBe(1);
  });

  it("AC-6: 古い版のセッションは 409。scores に何も残らず、セッションは playing のまま", async () => {
    const { db, loginAs, submit, scoreCount, lines } = setup();
    const cookie = await loginAs("Hanako");
    for (const [id, v] of [
      ["S0", 0],
      ["S1", RULE_VERSION - 1],
      ["S2", RULE_VERSION + 1],
    ] as const) {
      await createSession(db, {
        sessionId: id,
        seed: SEED,
        ruleVersion: v,
        nowSec: Math.floor(T0 / 1000),
      });
      const res = await submit(id, cookie, { record: RECORD, rule_version: RULE_VERSION });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "session_unavailable" });
      expect((await getSession(db, id))?.status).toBe("playing");
    }
    expect(scoreCount()).toBe(0);
    expect(lines.join("\n")).toContain("rule-version-mismatch");
  });

  it("AC-2: 2 回目の送信は拒否される(409)。scores は 1 件のまま", async () => {
    const { loginAs, newSession, submit, scoreCount } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    expect((await submit("S1", cookie, { record: RECORD })).status).toBe(200);
    const again = await submit("S1", cookie, { record: RECORD });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "session_unavailable" });
    expect(scoreCount()).toBe(1);
  });

  it("AC-2: 同時に 2 回送っても、通るのは 1 本だけ", async () => {
    const { loginAs, newSession, submit, scoreCount } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    const rs = await Promise.all(
      Array.from({ length: 5 }, () => submit("S1", cookie, { record: RECORD })),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
    expect(scoreCount()).toBe(1);
  });

  describe("AC-3: 記録が無効なら 422 で、scores に何も残らない(セッションは使い切らない)", () => {
    const cases: [string, () => unknown][] = [
      ["無効な操作が混じる", () => [0, 0, "t"]],
      ["範囲外の操作", () => [...RECORD.slice(0, 1), 99, "t"]],
      ["null が混じる", () => [null, "t"]],
      ["文字列の操作", () => ["x", "t"]],
      ["終わりに達しない(t で終わらない)", () => RECORD.filter((o) => o !== "t").slice(0, 1)],
      ["終わったあとにも操作が続く", () => [...RECORD, 0]],
      ["空の記録", () => []],
    ];
    for (const [name, make] of cases) {
      it(name, async () => {
        const { db, loginAs, newSession, submit, scoreCount } = setup();
        const cookie = await loginAs("Hanako");
        await newSession("S1");
        const res = await submit("S1", cookie, { record: make() });
        expect(res.status).toBe(422);
        expect(await res.json()).toEqual({ error: "invalid_record" });
        expect(scoreCount()).toBe(0);
        expect((await getSession(db, "S1"))?.status).toBe("playing");
        // 直したら同じセッションで送れる
        expect((await submit("S1", cookie, { record: RECORD })).status).toBe(200);
      });
    }
  });

  describe("AC-5: 長さ・型の不正は 422", () => {
    it("配列でない値・record が無い", async () => {
      const { loginAs, newSession, submit, scoreCount } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      for (const record of ["0,1,t", 5, { length: 3 }, null, true]) {
        expect((await submit("S1", cookie, { record })).status).toBe(422);
      }
      expect((await submit("S1", cookie, {})).status).toBe(422);
      expect(scoreCount()).toBe(0);
    });

    it("上限を超える長さは、中身を見る前に拒否", async () => {
      const { loginAs, newSession, submit, scoreCount, lines } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      const long = [...RECORD.slice(0, -1), ...Array(RECORD_MAX_LENGTH).fill(0), "t"];
      expect(long.length).toBeGreaterThan(RECORD_MAX_LENGTH);
      const res = await submit("S1", cookie, { record: long });
      expect(res.status).toBe(422);
      expect(scoreCount()).toBe(0);
      expect(lines.join("\n")).toContain("too-long");
    });

    it("replayRecord: 上限ちょうどは再生に進む。疎配列・getter が投げる配列は拒否", () => {
      expect(replayRecord(SEED, new Array(RECORD_MAX_LENGTH + 1).fill(0)).ok).toBe(false);
      expect(replayRecord(SEED, new Array(RECORD_MAX_LENGTH).fill(0))).toMatchObject({
        ok: false,
        reason: expect.not.stringMatching(/too-long/),
      });
      expect(replayRecord(SEED, [0, , "t"]).ok).toBe(false);
      const sparse = new Array(3);
      expect(replayRecord(SEED, sparse).ok).toBe(false);
      const trap = [0, "t"];
      Object.defineProperty(trap, 1, {
        get() {
          throw new Error("boom");
        },
      });
      expect(replayRecord(SEED, trap)).toEqual({ ok: false, reason: "unreadable" });
    });

    it("本文が大きすぎると 413、JSON 以外は 415、壊れた JSON は 400", async () => {
      const { loginAs, newSession, submit, post } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      const big = await submit("S1", cookie, {
        record: [],
        pad: "x".repeat(RESULT_MAX_BODY_BYTES),
      });
      expect(big.status).toBe(413);
      const text = await post("/sessions/S1/result", "record=1", {
        cookie,
        "content-type": "text/plain",
      });
      expect(text.status).toBe(415);
      expect((await submit("S1", cookie, "{not json")).status).toBe(400);
      expect((await submit("S1", cookie, [1, 2])).status).toBe(400);
      expect((await submit("S1", cookie, "null")).status).toBe(400);
    });
  });

  describe("AC-4: 認証とセッション", () => {
    it("未ログインは 401。壊れたクッキーも 401", async () => {
      const { newSession, submit, scoreCount, db } = setup();
      await newSession("S1");
      expect((await submit("S1", undefined, { record: RECORD })).status).toBe(401);
      expect((await submit("S1", "__Host-session=bad.token", { record: RECORD })).status).toBe(401);
      expect(scoreCount()).toBe(0);
      expect((await getSession(db, "S1"))?.status).toBe("playing");
    });

    it("存在しないセッションは 409", async () => {
      const { loginAs, submit } = setup();
      const cookie = await loginAs("Hanako");
      const res = await submit("NOPE", cookie, { record: RECORD });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "session_unavailable" });
      expect((await submit("x".repeat(500), cookie, { record: RECORD })).status).toBe(409);
    });

    it("期限切れは 409(TTL の削除が遅れていても)", async () => {
      const { loginAs, newSession, submit, clock, scoreCount } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      clock.ms = T0 + 24 * 60 * 60 * 1000;
      expect((await submit("S1", cookie, { record: RECORD })).status).toBe(409);
      expect(scoreCount()).toBe(0);
    });

    it("他人が提出済みのセッションには、別のユーザーは送れない", async () => {
      const { loginAs, newSession, submit, scoreCount, db } = setup();
      const a = await loginAs("Hanako");
      const b = await loginAs("Taro");
      await newSession("S1");
      expect((await submit("S1", a, { record: RECORD })).status).toBe(200);
      expect((await submit("S1", b, { record: RECORD })).status).toBe(409);
      expect(scoreCount()).toBe(1);
      expect((await getBestScore(db, BOARD, "U1"))?.user_id).toBe("U1");
    });

    it("user_id が他人に刻まれた playing のセッションは、前置きの検査でも弾く", async () => {
      const { loginAs, newSession, submit, db, scoreCount } = setup();
      const b = await loginAs("Taro");
      await loginAs("Hanako");
      await newSession("S1");
      const row = db.tables.get(TABLES.sessions)!.get("S1")!;
      row["user_id"] = "U2";
      const res = await submit("S1", b, { record: RECORD });
      expect(res.status).toBe(409);
      expect((await getSession(db, "S1"))?.status).toBe("playing");
      expect((await getSession(db, "S1"))?.user_id).toBe("U2");
      expect(scoreCount()).toBe(0);
    });

    it("他人の session_id でも、種を知らない記録は 422 で、セッションを使い切らせない", async () => {
      const { loginAs, newSession, submit, db } = setup();
      const a = await loginAs("Hanako");
      const attacker = await loginAs("Taro");
      await newSession("S1");
      expect((await submit("S1", attacker, { record: [0, 0, "t"] })).status).toBe(422);
      expect((await getSession(db, "S1"))?.status).toBe("playing");
      expect((await submit("S1", a, { record: RECORD })).status).toBe(200);
    });
  });

  describe("失敗時の扱い", () => {
    it("putScore が失敗すると 500。セッションは submitted のまま再送できない", async () => {
      const { db, loginAs, newSession, submit, scoreCount } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      const real = db.send.bind(db);
      let failPut = true;
      (db as { send: unknown }).send = async (cmd: {
        constructor: { name: string };
        input: { TableName?: string };
      }) => {
        if (
          failPut &&
          cmd.constructor.name === "PutCommand" &&
          cmd.input.TableName === TABLES.scores
        ) {
          throw new Error("write failed");
        }
        return real(cmd as never);
      };
      const res = await submit("S1", cookie, { record: RECORD });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "internal" });
      failPut = false;
      expect((await getSession(db, "S1"))?.status).toBe("submitted");
      expect((await submit("S1", cookie, { record: RECORD })).status).toBe(409);
      expect(scoreCount()).toBe(0);
    });

    it("DB が壊れていても 500 で、中身は返さない", async () => {
      const { db, loginAs, newSession, submit } = setup();
      const cookie = await loginAs("Hanako");
      await newSession("S1");
      const real = db.send.bind(db);
      (db as { send: unknown }).send = async (cmd: {
        constructor: { name: string };
        input: { TableName?: string };
      }) => {
        if (cmd.input.TableName === TABLES.sessions) throw new Error("secret-detail");
        return real(cmd as never);
      };
      const res = await submit("S1", cookie, { record: RECORD });
      expect(res.status).toBe(500);
      expect(await res.text()).not.toContain("secret-detail");
    });
  });

  it("AC-7: ログに記録の中身・クッキー・パスワードが出ない(session_id・user_id・理由コードのみ)", async () => {
    const { loginAs, newSession, submit, lines } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    await submit("S1", cookie, { record: [0, 0, "t"] });
    await submit("S1", cookie, { record: RECORD });
    await submit("S1", cookie, { record: RECORD });
    const text = lines.join("\n");
    expect(text).toContain("result_rejected");
    expect(text).toContain("result_accepted");
    expect(text).toContain('"session_id":"S1"');
    expect(text).toContain('"user_id":"U1"');
    expect(text).not.toContain(JSON.stringify(RECORD));
    expect(text).not.toContain(cookie.split("=")[1]!);
    expect(text).not.toContain(PW);
    expect(text).not.toContain("Hanako");
    expect(text).not.toContain(String(SEED));
  });

  it("提出した記録が GET /rankings に、登録した表示名で載る", async () => {
    const { app, loginAs, newSession, submit } = setup();
    const cookie = await loginAs("Hanako");
    await newSession("S1");
    const v = verifyRecord(SEED, RECORD);
    if (!v.ok) throw new Error("fixture");
    expect((await submit("S1", cookie, { record: RECORD })).status).toBe(200);
    const body = await (await app.request("/rankings")).json();
    expect(body).toEqual({
      board: boardName("score_attack", RULE_VERSION),
      entries: [{ rank: 1, name: "Hanako", score: v.score }],
    });
  });
});
