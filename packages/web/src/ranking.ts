import type { ApiClient } from "./api";
import { rankingTexts } from "./rankingTexts";

// ランキングの取得と、応答から表示用の行を作る判断。DOM にも保存領域にも触れない。
// 表示に使うのは順位・名前・点数だけ(応答にそれ以外があっても読まない)。

/** API が返す上限。これを超えて届いても、先頭からここまでしか出さない。 */
export const RANKING_LIMIT = 20;
/** 名前の表示の上限(コードポイント)。API の上限と同じ。 */
export const NAME_SHOW_MAX = 12;
/** 取り終えてから、次に取りに行ってよいまでの最短の間隔。API 側にも 30 秒の保持があるので連打を止めるだけ。 */
export const RELOAD_COOLDOWN_MS = 5_000;
/** `Retry-After` で待つ長さの上限。中間経路が極端に大きな値を返しても、更新が効かなくなりきらないように。 */
export const RETRY_AFTER_MAX_MS = 60_000;

/** 取り終えた時刻から、次に取りに行ってよい時刻を決める。 */
export function nextAllowedAt(finishedAt: number, retryAfterSec: number | null): number {
  const wanted = retryAfterSec === null ? 0 : retryAfterSec * 1000;
  return finishedAt + Math.max(RELOAD_COOLDOWN_MS, Math.min(wanted, RETRY_AFTER_MAX_MS));
}

export interface RankingRow {
  rank: number;
  name: string;
  score: number;
}

/** 制御文字・書式文字(向きを変える文字など)を除き、長ければ切り詰める。 */
export function cleanName(raw: string): string {
  const text = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim();
  const chars = [...text];
  return chars.length > NAME_SHOW_MAX ? `${chars.slice(0, NAME_SHOW_MAX - 1).join("")}…` : text;
}

/**
 * `GET /rankings` の応答から行を作る。形が想定と違えば null(1 行でも違えば全体を出さない)。
 * 順位は 1 始まりの連番であること。上限を超えて届いたら先頭の上限件数だけ。
 */
export function buildRows(data: unknown): RankingRow[] | null {
  if (data === null || typeof data !== "object") return null;
  const entries = (data as Record<string, unknown>)["entries"];
  if (!Array.isArray(entries)) return null;
  const rows: RankingRow[] = [];
  for (const [i, e] of entries.slice(0, RANKING_LIMIT).entries()) {
    if (e === null || typeof e !== "object") return null;
    const { rank, name, score } = e as Record<string, unknown>;
    if (rank !== i + 1) return null;
    if (typeof name !== "string") return null;
    if (typeof score !== "number" || !Number.isSafeInteger(score) || score < 0) return null;
    const shown = cleanName(name);
    if (shown === "") return null;
    rows.push({ rank: i + 1, name: shown, score });
  }
  return rows;
}

/** ログイン中の表示名と同じ名前の行か(名前は一意なので、名前だけで自分の行と分かる)。 */
export function isSelf(row: RankingRow, displayName: string | null): boolean {
  return displayName !== null && cleanName(displayName) === row.name;
}

/** 1 行ぶんの文字。 */
export function rowText(row: RankingRow): { rank: string; name: string; score: string } {
  return {
    rank: rankingTexts.rank(row.rank),
    name: row.name,
    score: rankingTexts.score(row.score),
  };
}

export type RankingState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "rows"; rows: RankingRow[] }
  | { kind: "failed"; reason: "network" | "busy" | "server" };

/** 状態を画面の一言にする(行の一覧は別に出す)。 */
export function stateNote(state: RankingState): string | null {
  switch (state.kind) {
    case "loading":
      return rankingTexts.loading;
    case "empty":
      return rankingTexts.empty;
    case "failed":
      return rankingTexts[state.reason];
    default:
      return null;
  }
}

/**
 * ランキングの取得。開いたときに `load` を呼ぶ。
 * 取得中は同じ要求を共有し(連打で増やさない)、取り終えてから間隔が空くまでは取り直さず前の状態を返す。
 * 503 の `Retry-After` があれば、その秒数も待つ。失敗は例外にせず状態で返す(ゲームには影響しない)。
 */
export class RankingBoard {
  #state: RankingState = { kind: "idle" };
  #inflight: Promise<RankingState> | null = null;
  #nextAt = 0;
  /** `#nextAt` を決めた時刻(取り終えた時刻)。 */
  #finishedAt = 0;
  readonly #client: ApiClient;
  readonly #nowMs: () => number;

  constructor(client: ApiClient, nowMs: () => number) {
    this.#client = client;
    this.#nowMs = nowMs;
  }

  get state(): RankingState {
    return this.#state;
  }

  /** 今すぐ取りに行ってよいか(更新ボタンの有効・無効に使う)。 */
  get ready(): boolean {
    if (this.#inflight !== null) return false;
    const now = this.#nowMs();
    // 時計が取り終えた時刻より戻っていたら、待ちを今を基準に引き直す(待ちが延びない)。
    if (now < this.#finishedAt) {
      this.#nextAt = now + (this.#nextAt - this.#finishedAt);
      this.#finishedAt = now;
    }
    return now >= this.#nextAt;
  }

  load(): Promise<RankingState> {
    if (this.#inflight !== null) return this.#inflight;
    if (!this.ready) return Promise.resolve(this.#state);
    this.#state = { kind: "loading" };
    const p = this.#run()
      .then((state) => {
        this.#state = state;
        return state;
      })
      .finally(() => {
        this.#inflight = null;
      });
    this.#inflight = p;
    return p;
  }

  async #run(): Promise<RankingState> {
    let retryAfterSec: number | null = null;
    let state: RankingState;
    try {
      const r = await this.#client.request("GET", "/rankings");
      if (!r.ok) {
        retryAfterSec = r.retryAfterSec;
        state = {
          kind: "failed",
          reason: r.kind === "network" ? "network" : r.kind === "busy" ? "busy" : "server",
        };
      } else {
        const rows = buildRows(r.data);
        state =
          rows === null
            ? { kind: "failed", reason: "server" }
            : rows.length === 0
              ? { kind: "empty" }
              : { kind: "rows", rows };
      }
    } catch {
      state = { kind: "failed", reason: "network" };
    }
    try {
      this.#finishedAt = this.#nowMs();
      this.#nextAt = nextAllowedAt(this.#finishedAt, retryAfterSec);
    } catch {
      this.#finishedAt = 0;
      this.#nextAt = 0;
    }
    return state;
  }
}
