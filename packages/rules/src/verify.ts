import { createInitialState } from "./state";
import { isStageId, type StageId } from "./stage";
import { step } from "./step";
import type { EndReason, InvalidReason, Op, State } from "./types";

/** 拒否の理由コード。入力の中身は混ぜない。 */
export type RejectReason =
  InvalidReason | "not-array" | "empty" | "not-ended" | "unreadable" | "bad-stage";

export type VerifyResult =
  | {
      readonly ok: true;
      readonly score: number;
      readonly turns: number;
      readonly endReason: EndReason;
      readonly state: State;
    }
  | { readonly ok: false; readonly index: number; readonly reason: RejectReason };

function reject(index: number, reason: RejectReason): VerifyResult {
  return { ok: false, index, reason };
}

/**
 * サーバーの再生用。ブラウザから届いた記録(型は信用しない)を種から遊び直す。
 * 無効な操作が1つでもあれば、終わりに達していなければ、記録ごと拒否する。
 * 最初の問題で止まるので、時間は記録の長さを超えない。
 * stage を省くとスコアアタック。知らないステージは拒否する(型は信用しない)。
 */
export function verifyRecord(seed: number, record: unknown, stage?: unknown): VerifyResult {
  if (stage !== undefined && !isStageId(stage)) return reject(0, "bad-stage");
  if (!Array.isArray(record)) return reject(0, "not-array");
  try {
    const length = record.length;
    if (length === 0) return reject(0, "empty");
    let state = createInitialState(seed, stage as StageId | undefined);
    for (let i = 0; i < length; i++) {
      const op: unknown = record[i];
      const r = step(state, op as Op);
      if (!r.valid) return reject(i, r.reason);
      state = r.state;
    }
    if (state.ended === null) return reject(length, "not-ended");
    return {
      ok: true,
      score: state.served,
      turns: state.turn,
      endReason: state.ended.reason,
      state,
    };
  } catch {
    return reject(0, "unreadable");
  }
}
