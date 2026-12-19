// 注意: `stage` の検査はセッション取得より前に行う(拒否で DB を引かず、セッションも使い切らない)。
import { RULE_VERSION, verifyRecord } from "@hanare/rules";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { requireAuth } from "../auth/require-auth";
import type { GetSigningKey } from "../auth/signing-key";
import type { Db } from "../db/client";
import { boardName, submitScore } from "../db/scores";
import { SessionNotPlayableError, getSession, markSubmitted } from "../db/sessions";
import { logEvent, type LogSink } from "../log";

export interface ResultDeps {
  db: () => Db;
  nowMs: () => number;
  getSigningKey: GetSigningKey;
  log: LogSink;
}

// 記録の上限。操作は 1 つが 1〜3 文字(`8,` や `"w",`)なので、2000 手でも本文は 10KB に届かない。
// 1 手は最短でも制限時間 2.5 秒(画面が計る)なので、2000 手は 80 分以上の連続プレイ。正当な記録は超えない。
// 巨大な配列で再生の時間を稼がれないよう、本文のバイト数(先)と要素数(後)の両方で止める。
export const RESULT_MAX_BODY_BYTES = 16 * 1024;
export const RECORD_MAX_LENGTH = 2000;
const SESSION_ID_MAX = 128;

export type ReplayResult =
  { ok: true; score: number; turns: number } | { ok: false; reason: string };

// 記録を再生して点数を出す。再生に入る前に長さを見るので、時間は RECORD_MAX_LENGTH を超えない。
// 配列でない値・疎配列・無効な操作・終わりに達しない記録は、rules の verifyRecord が理由コード付きで拒否する。
export function replayRecord(seed: number, record: unknown): ReplayResult {
  if (Array.isArray(record) && record.length > RECORD_MAX_LENGTH) {
    return { ok: false, reason: "too-long" };
  }
  const r = verifyRecord(seed, record);
  return r.ok ? { ok: true, score: r.score, turns: r.turns } : { ok: false, reason: r.reason };
}

// 記録の提出。点数はリクエストから読まず、セッションの種で再生した結果だけを保存する。
//
// 応答コードは意図して少なくしてある(区別が増えるほど、検証の抜け穴を探る手がかりになる):
//   401 unauthorized          ログインしていない(requireAuth)
//   413 / 415 / 400           本文の大きさ・種類・JSON の壊れ(ほかのルートと同じ)
//   422 invalid_record        記録が受け付けられない(長すぎ・配列でない・無効な操作・終わりに達しない)。
//                             理由の細目は応答に出さず、ログに理由コードだけ残す。
//   409 session_unavailable   セッションが無い / 期限切れ / 他人のもの / 提出済み / 旧版(区別しない)
//   500 internal              サーバーの異常(DB の失敗、再生中の内部の例外)
//
// 順序が大事:
//   1. 記録を再生して検証する(失敗してもセッションは使い切らない。ここまでは何も書かない)。
//      種を知らない人は有効な記録を作れないので、session_id だけ知っていても先に提出して
//      使い切ることはできない。
//   2. markSubmitted(playing → submitted と user_id を 1 回の条件付き更新で)。同時に 2 回来ても 1 本だけ通る。
//   3. submitScore(人ごとの最高点の行へ。既存より高いときだけ書く。#75)。
//   2 と 3 を逆にすると、点数だけ残って再送でき、1 セッションで何度も最高点を狙えてしまう。
//   submitScore が失敗してもセッションは submitted のままで、再送はできない(安全側: 二重に載るより、
//   1 回の記録を失う方を選ぶ)。この場合は 500 を返し、session_id 付きでログに残す。
//   最高点でなかった提出は失敗ではなく、通常どおり 200 で点数を返す(ランキングは変わらない)。
export function mountResult(app: Hono, deps: ResultDeps): void {
  app.post(
    "/sessions/:id/result",
    requireAuth({ db: deps.db, nowMs: deps.nowMs, getSigningKey: deps.getSigningKey }),
    bodyLimit({
      maxSize: RESULT_MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const userId = c.get("userId");
      const nameKey = c.get("nameKey");
      const sessionId = c.req.param("id");
      c.header("Cache-Control", "no-store");
      if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json")) {
        return c.json({ error: "unsupported_media_type" }, 415);
      }
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return c.json({ error: "invalid_body" }, 400);
      }
      // 読むのは record だけ。score・rule_version などが混ざっていても見ない。
      const record = (body as Record<string, unknown>)["record"];
      const rejectRecord = (reason: string) => {
        logEvent(deps.log, "warn", "result_rejected", {
          session_id: sessionId,
          user_id: userId,
          reason,
        });
        return c.json({ error: "invalid_record" }, 422);
      };
      // ランキングはスコアアタックだけ。ステージ制の記録(stage を付けたもの)は、スコアアタックの板に
      // 載せてはいけないので、再生に入る前に拒否する(値は読まない。何も書かず、セッションも使い切らない)。
      if (Object.hasOwn(body, "stage")) return rejectRecord("stage-not-accepted");
      const unavailable = (reason: string) => {
        logEvent(deps.log, "warn", "result_rejected", {
          session_id: sessionId,
          user_id: userId,
          reason,
        });
        return c.json({ error: "session_unavailable" }, 409);
      };

      try {
        const nowMs = deps.nowMs();
        const nowSec = Math.floor(nowMs / 1000);
        if (sessionId.length > SESSION_ID_MAX) return unavailable("session-unavailable");
        const session = await getSession(deps.db(), sessionId);
        // getSession は期限切れも返す。提出済み・他人に刻まれたものも、ここで先に弾く
        // (最終的な正は markSubmitted の条件。これは無駄な再生を避けるための前置き)。
        if (
          session === undefined ||
          session.status !== "playing" ||
          session.expires_at <= nowSec ||
          (session.user_id !== undefined && session.user_id !== userId)
        ) {
          return unavailable("session-unavailable");
        }

        // 古い版のセッションは提出できない扱いにする。版ごとの rules のレジストリを持たないので、
        // 現行の rules で再生すると、旧版の板(score_attack#v<旧>)に新ルールの点数が載ってしまう。
        // セッションの有効期限は短いので影響は限られる。RULE_VERSION を上げるときは、
        // 古い記録は捨てる前提(再生できるのは、そのセッションの版と同じ版の rules だけ)。
        // 何も書かず、セッションも使い切らない。
        if (session.rule_version !== RULE_VERSION) return unavailable("rule-version-mismatch");

        // 種はセッションに保存したものだけを使う(リクエストの rule_version は読まない)。
        const replay = replayRecord(session.seed, record);
        if (!replay.ok) {
          // unreadable は rules 内部の例外。JSON 由来の配列では起きないので、クライアントの誤りではなく
          // サーバーの異常として扱う(記録の中身は出さない)。
          if (replay.reason === "unreadable") {
            logEvent(deps.log, "error", "result_error", {
              session_id: sessionId,
              user_id: userId,
              reason: replay.reason,
            });
            return c.json({ error: "internal" }, 500);
          }
          return rejectRecord(replay.reason);
        }

        try {
          await markSubmitted(deps.db(), sessionId, nowSec, userId);
        } catch (e) {
          if (e instanceof SessionNotPlayableError) return unavailable("session-unavailable");
          throw e;
        }
        const { updated } = await submitScore(deps.db(), {
          sessionId,
          board: boardName(session.mode, session.rule_version),
          userId,
          nameKey,
          score: replay.score,
          turns: replay.turns,
          log: record as unknown[],
          createdAt: new Date(nowMs),
        });
        logEvent(deps.log, "info", "result_accepted", {
          session_id: sessionId,
          user_id: userId,
          score: replay.score,
          best: updated,
        });
        return c.json({ score: replay.score, turns: replay.turns });
      } catch (e) {
        // markSubmitted のあとの失敗は、セッションが submitted のまま残る(再送不可)。
        logEvent(deps.log, "error", "result_error", { session_id: sessionId, error: e });
        return c.json({ error: "internal" }, 500);
      }
    },
  );
}
