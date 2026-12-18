import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { MIN_KEY_BYTES } from "./token";

// 署名の鍵は SSM Parameter Store(SecureString)に置く。Secrets Manager は月額がかかるので使わない。
// パラメータの値は「base64 でエンコードした 32 バイト以上の乱数」(例: openssl rand -base64 32)。
// 取得はキャッシュして呼び出しを減らす。キャッシュ期間は 5 分(仮): 鍵を差し替えたとき、
// 古い Lambda 実行環境が古い鍵を使い続ける最大の長さでもある。
// 失敗はキャッシュしない。エラーに値は含めない(AWS の SDK のエラーにも値は載らないが、念のため作り直す)。

export const SIGNING_KEY_CACHE_MS = 5 * 60 * 1000;

export type GetSigningKey = () => Promise<Uint8Array>;

// SSMClient のうち使う部分だけ(テストで差し替える)。
export interface SsmLike {
  send(
    command: GetParameterCommand,
  ): Promise<{ Parameter?: { Value?: string | undefined } | undefined }>;
}

export interface SsmSigningKeyOptions {
  paramName: string;
  nowMs: () => number;
  client?: SsmLike;
}

const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

export function createSsmSigningKeyProvider(opts: SsmSigningKeyOptions): GetSigningKey {
  let client: SsmLike | undefined = opts.client;
  let cached: { key: Uint8Array; at: number } | undefined;
  let inflight: Promise<Uint8Array> | undefined;

  async function load(): Promise<Uint8Array> {
    if (opts.paramName === "") throw new Error("SESSION_KEY_PARAM is not set");
    client ??= new SSMClient({}) as unknown as SsmLike;
    let value: string | undefined;
    try {
      const out = await client.send(
        new GetParameterCommand({ Name: opts.paramName, WithDecryption: true }),
      );
      value = out.Parameter?.Value;
    } catch {
      throw new Error("signing key fetch failed");
    }
    if (!value || !BASE64.test(value)) throw new Error("signing key is missing or malformed");
    const key = new Uint8Array(Buffer.from(value, "base64"));
    if (key.length < MIN_KEY_BYTES) throw new Error("signing key is too short");
    return key;
  }

  return async () => {
    const now = opts.nowMs();
    if (cached && now - cached.at < SIGNING_KEY_CACHE_MS) return cached.key;
    // 同時に呼ばれたときは 1 回の取得を共有する。
    inflight ??= load()
      .then((key) => {
        cached = { key, at: opts.nowMs() };
        return key;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  };
}
