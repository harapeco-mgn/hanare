/**
 * API クライアント。同じドメインの `/api/*` を fetch で呼ぶ。DOM にも保存領域にも触れない。
 *
 * 入口(CloudFront の OAC)は、本文のある要求に本文の SHA-256(16 進)を `x-amz-content-sha256` で求める。
 * 付け忘れると 403 になるので、付ける処理はここ 1 か所に集める。本文がなければ空の本文のハッシュを付ける。
 * 結果は例外ではなく判別可能な型で返す(通信の失敗も `kind: "network"` で返る)。
 */

/** 差し替えられる fetch(テストでは偽物を入れる)。 */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type FailureKind =
  "invalid_credentials" | "conflict" | "invalid_input" | "busy" | "network" | "server";

export interface Failure {
  ok: false;
  kind: FailureKind;
  /** API の `error` コード(400 のときの項目の見分けに使う)。無ければ null。 */
  code: string | null;
  /** 429/503 の `Retry-After`(秒)。無ければ null。 */
  retryAfterSec: number | null;
}

export type ApiResult<T> = { ok: true; status: number; data: T } | Failure;

export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function failure(
  kind: FailureKind,
  code: string | null = null,
  retry: number | null = null,
): Failure {
  return { ok: false, kind, code, retryAfterSec: retry };
}

function kindOf(status: number): FailureKind {
  if (status === 400) return "invalid_input";
  if (status === 401) return "invalid_credentials";
  if (status === 409) return "conflict";
  if (status === 429 || status === 503) return "busy";
  return "server";
}

function retryAfter(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (raw === null || !/^\d{1,6}$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

export type Method = "GET" | "POST" | "DELETE";

export interface ApiClient {
  /**
   * 共通の呼び出し。`body` があれば JSON にして、その本文のハッシュを付ける。無ければ空の本文のハッシュ。
   * #41(記録の送信)・#43(退会)はこれを使う。成功時の `data` は JSON(本文が空なら null)。
   */
  request(method: Method, path: string, body?: unknown): Promise<ApiResult<unknown>>;
  register(name: string, password: string): Promise<ApiResult<RegisterData>>;
  login(name: string, password: string): Promise<ApiResult<LoginData>>;
  logout(): Promise<ApiResult<null>>;
  recover(name: string, recoveryCode: string, newPassword: string): Promise<ApiResult<RecoverData>>;
}

export interface RegisterData {
  userId: string;
  displayName: string;
  recoveryCode: string;
}
export interface LoginData {
  userId: string;
  displayName: string;
}
export interface RecoverData {
  recoveryCode: string;
}

function str(value: unknown, key: string): string | null {
  if (value === null || typeof value !== "object") return null;
  const v = (value as Record<string, unknown>)[key];
  return typeof v === "string" && v !== "" ? v : null;
}

export function createApiClient(fetchFn: FetchLike, base = "/api"): ApiClient {
  async function request(
    method: Method,
    path: string,
    body?: unknown,
  ): Promise<ApiResult<unknown>> {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const headers: Record<string, string> = {
      "x-amz-content-sha256": text === undefined ? EMPTY_SHA256 : await sha256Hex(text),
    };
    if (text !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await fetchFn(`${base}${path}`, {
        method,
        headers,
        ...(text === undefined ? {} : { body: text }),
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      return failure("network");
    }
    let json: unknown = null;
    try {
      const raw = await res.text();
      json = raw === "" ? null : JSON.parse(raw);
    } catch {
      json = null;
      if (res.ok) return failure("server");
    }
    if (!res.ok) {
      return failure(kindOf(res.status), str(json, "error"), retryAfter(res));
    }
    return { ok: true, status: res.status, data: json };
  }

  /** 成功の応答の形が想定と違うときは、画面に出せる「サーバー側の失敗」として扱う。 */
  function shaped<T>(r: ApiResult<unknown>, pick: (data: unknown) => T | null): ApiResult<T> {
    if (!r.ok) return r;
    const data = pick(r.data);
    return data === null ? failure("server") : { ok: true, status: r.status, data };
  }

  return {
    request,
    async register(name, password) {
      const r = await request("POST", "/users", { name, password });
      return shaped(r, (d) => {
        const userId = str(d, "user_id");
        const displayName = str(d, "display_name");
        const recoveryCode = str(d, "recovery_code");
        return userId && displayName && recoveryCode ? { userId, displayName, recoveryCode } : null;
      });
    },
    async login(name, password) {
      const r = await request("POST", "/login", { name, password });
      return shaped(r, (d) => {
        const userId = str(d, "user_id");
        const displayName = str(d, "display_name");
        return userId && displayName ? { userId, displayName } : null;
      });
    },
    async logout() {
      const r = await request("POST", "/logout");
      return r.ok ? { ok: true, status: r.status, data: null } : r;
    },
    async recover(name, recoveryCode, newPassword) {
      const r = await request("POST", "/password/recover", {
        name,
        recovery_code: recoveryCode,
        new_password: newPassword,
      });
      return shaped(r, (d) => {
        const code = str(d, "recovery_code");
        return code ? { recoveryCode: code } : null;
      });
    },
  };
}
