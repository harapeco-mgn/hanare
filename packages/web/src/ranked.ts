import type { Op, State } from "@hanare/rules";
import type { ApiClient, FailureKind } from "./api";
import { texts } from "./texts";

/** 受け取ってから、使わずに置いておける長さ。サーバー側の寿命(24 時間)より十分短く取る。 */
export const TICKET_MAX_AGE_MS = 60 * 60 * 1000;
/** 取得の応答がこれより遅いときは、取得中のままでも次の取得を始められる(固まった要求で止まらない)。 */
export const PREFETCH_STALE_MS = 30 * 1000;

const SEED_SPACE = 2 ** 32;
const SESSION_ID_MAX = 128;

interface Ticket {
  readonly sessionId: string;
  readonly seed: number;
  readonly atMs: number;
}

export type SubmitOutcome =
  { kind: "skipped" } | { kind: "sent" } | { kind: "failed"; reason: FailureKind };

/** 取得の応答の形を確かめる。想定と違えば null(その回は従来の種で遊ぶだけ)。 */
function ticketFrom(data: unknown, atMs: number): Ticket | null {
  if (data === null || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const id = d["session_id"];
  const seed = d["seed"];
  if (typeof id !== "string" || id === "" || id.length > SESSION_ID_MAX) return null;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed >= SEED_SPACE) {
    return null;
  }
  return { sessionId: id, seed, atMs };
}

/**
 * ランキングに載せる遊びの、種の受け取りと記録の送信。DOM にも保存領域にも触れない。
 *
 * 開始を待たせない方式: 種は「次の遊び」の分を先に取っておく(ログイン直後・遊びの開始時)。
 * `take()` は同期で、取れていればその種(サーバーの種)、間に合っていなければ画面側の種で遊ぶ(送らない)。
 * 遊びの途中で種を差し替えることは無い(種は `take()` の瞬間に決まる)。
 * 種と記録はメモリだけに置く(localStorage には残さない)。
 */
export class RankedSource {
  readonly #client: Pick<ApiClient, "request">;
  readonly #userId: () => string | null;
  readonly #nowMs: () => number;
  readonly #localSeed: () => number;
  #ticket: Ticket | null = null;
  #generation = 0;
  #fetchingSinceMs: number | null = null;
  /** いま遊んでいる(または終えて送る前の)遊びの、サーバー側の ID と、始めたときのログイン中の人。 */
  #active: { sessionId: string; userId: string } | null = null;

  constructor(
    client: Pick<ApiClient, "request">,
    userId: () => string | null,
    nowMs: () => number,
    localSeed: () => number,
  ) {
    this.#client = client;
    this.#userId = userId;
    this.#nowMs = nowMs;
    this.#localSeed = localSeed;
  }

  /** 終了時に記録を送る遊びか(送らない遊びでは、結果画面に何も出さないために使う)。 */
  get sendable(): boolean {
    return this.#active !== null && this.#userId() === this.#active.userId;
  }

  /** 次の遊びの分の種を先に取る。ログインしていなければ何もしない。待たない(結果は後で入る)。 */
  prefetch(): Promise<void> {
    const now = this.#nowMs();
    if (this.#userId() === null || this.#ticketFresh(now)) return Promise.resolve();
    if (
      this.#fetchingSinceMs !== null &&
      isWithin(now - this.#fetchingSinceMs, PREFETCH_STALE_MS)
    ) {
      return Promise.resolve();
    }
    const generation = ++this.#generation;
    this.#fetchingSinceMs = now;
    return this.#client.request("POST", "/sessions").then(
      (r) => {
        if (generation !== this.#generation) return;
        this.#fetchingSinceMs = null;
        if (!r.ok || this.#userId() === null) return;
        this.#ticket = ticketFrom(r.data, this.#nowMs());
      },
      () => {
        if (generation === this.#generation) this.#fetchingSinceMs = null;
      },
    );
  }

  /** ログアウトなどで、取っておいた種と取得中の要求の結果を捨てる。 */
  drop(): void {
    this.#ticket = null;
    this.#fetchingSinceMs = null;
    this.#generation++;
  }

  /**
   * 新しい遊びの種を、いま決める(同期)。`forced`(開発用の ?seed=)があればそれで、送らない。
   * 取れていれば、その種で、終了時に送る。取れていなければ画面側の種で、送らない。
   */
  take(forced: number | null = null): number {
    this.#active = null;
    const userId = this.#userId();
    const ticket = this.#ticket;
    let seed: number;
    if (forced === null && userId !== null && ticket !== null && this.#ticketFresh(this.#nowMs())) {
      this.#ticket = null;
      this.#active = { sessionId: ticket.sessionId, userId };
      seed = ticket.seed;
    } else {
      seed = forced ?? this.#localSeed();
    }
    void this.prefetch();
    return seed;
  }

  /**
   * 終了時に呼ぶ。ログイン中の人が、サーバーの種で遊んだときだけ、記録(だけ)を 1 回送る。
   * 点数は送らない(サーバーが種と記録から数え直す)。失敗しても例外は投げず、自動で再試行もしない。
   */
  async finish(state: State, record: readonly Op[]): Promise<SubmitOutcome> {
    const active = this.#active;
    this.#active = null;
    if (active === null || state.ended === null) return { kind: "skipped" };
    // ステージ付きの遊びは、ランキングにも API にも載せない(送信の経路にステージを載せないので、ここで止める)。
    if (state.stage !== undefined) return { kind: "skipped" };
    if (this.#userId() !== active.userId) return { kind: "skipped" };
    const r = await this.#client.request(
      "POST",
      `/sessions/${encodeURIComponent(active.sessionId)}/result`,
      { record },
    );
    return r.ok ? { kind: "sent" } : { kind: "failed", reason: r.kind };
  }

  #ticketFresh(now: number): boolean {
    return this.#ticket !== null && isWithin(now - this.#ticket.atMs, TICKET_MAX_AGE_MS);
  }
}

/** 経過が 0 以上で上限未満か。壁時計が逆行して負になったものは、古いものとして扱う。 */
function isWithin(elapsedMs: number, limitMs: number): boolean {
  return elapsedMs >= 0 && elapsedMs < limitMs;
}

/** 送信の結果が、ログインが切れていた(作り直しが要る)ことを示すか。画面が次の遊びに移っていても見る。 */
export function loginExpired(outcome: SubmitOutcome): boolean {
  return outcome.kind === "failed" && outcome.reason === "invalid_credentials";
}

/** 結果画面の小さな一行。送らなかった(null)ときは何も出さない。 */
export function submitNote(outcome: SubmitOutcome | "sending"): string | null {
  if (outcome === "sending") return texts.submitSending;
  if (outcome.kind === "skipped") return null;
  if (outcome.kind === "sent") return texts.submitDone;
  switch (outcome.reason) {
    case "conflict":
      return texts.submitConflict;
    case "invalid_credentials":
      return texts.submitLoggedOut;
    case "network":
      return texts.submitNetwork;
    default:
      return texts.submitFailed;
  }
}
