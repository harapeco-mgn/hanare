import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// パスワードと復旧コードのハッシュ(Node 標準の scrypt)。ログイン(#33)と復旧(#34)は
// ここの verifySecret を再利用する。保存形にパラメータを含めるので、値を変えても古い行は検証できる。
//
// 保存形: scrypt$N=<n>,r=<r>,p=<p>$<salt(base64url)>$<hash(base64url)>

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

// N=2^15, r=8, p=1: メモリ 128*N*r = 32 MiB、手元で 1 回 70〜100ms 程度。
// Lambda はメモリ 512MB 程度を想定する(後で #38/#39 が設定。登録は 2 本並列でピーク約 64MiB)。登録は 2 回(パスワードと復旧コード)、
// ログインは 1 回走るだけなので、実行時間は秒に届かない。上げるときは Lambda のメモリも見直す。
export const SCRYPT_PARAMS: ScryptParams = { N: 2 ** 15, r: 8, p: 1 };

// 鍵長 64 バイト、ソルト 16 バイト(乱数)。
export const KEY_LENGTH = 64;
export const SALT_LENGTH = 16;

const PREFIX = "scrypt";

function derive(secret: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  const { N, r, p } = params;
  return new Promise((resolve, reject) => {
    // 既定の maxmem(32 MiB)は N=2^15,r=8 の所要量ちょうどで足りなくなるため、余裕を持たせる。
    const maxmem = 128 * N * r * 2 + 1024 * 1024;
    scrypt(secret.normalize("NFC"), salt, KEY_LENGTH, { N, r, p, maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashSecret(
  secret: string,
  params: ScryptParams = SCRYPT_PARAMS,
  salt: Buffer = randomBytes(SALT_LENGTH),
): Promise<string> {
  const key = await derive(secret, salt, params);
  return [
    PREFIX,
    `N=${params.N},r=${params.r},p=${params.p}`,
    salt.toString("base64url"),
    key.toString("base64url"),
  ].join("$");
}

// 保存値は信用しない(DB の改ざんや壊れた行で、巨大なメモリ・時間を使わされないため)。
// N: 2 のべき乗で 2^1〜2^17。scrypt の要件は「2 のべき乗かつ 1 より大」で、上限は本番値(2^15)の
//    4 倍まで。下限を 2 まで許すのは、テストが軽いパラメータ(N=2^4 など)を使うため。
// r: 1〜16、p: 1〜4。メモリ 128*N*r は 128 MiB までに抑える。
// 32 ビット演算(N & (N-1))は 2^32 を超えると誤判定するので使わず、安全な整数かどうかを先に見る。
const N_LOG2_MIN = 1;
const N_LOG2_MAX = 17;
const R_MAX = 16;
const P_MAX = 4;
const MEMORY_MAX_BYTES = 2 ** 27;

function isAcceptableParams({ N, r, p }: ScryptParams): boolean {
  if (![N, r, p].every((v) => Number.isSafeInteger(v))) return false;
  const log2 = Math.log2(N);
  if (!Number.isInteger(log2) || log2 < N_LOG2_MIN || log2 > N_LOG2_MAX) return false;
  if (r < 1 || r > R_MAX || p < 1 || p > P_MAX) return false;
  // OpenSSL の要件 N < 2^(16*r)。満たさないと derive が例外になるので、ここで弾く。
  if (log2 >= 16 * r) return false;
  return 128 * N * r <= MEMORY_MAX_BYTES;
}

function parse(stored: string): { params: ScryptParams; salt: Buffer; key: Buffer } | undefined {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== PREFIX) return undefined;
  const m = /^N=(\d+),r=(\d+),p=(\d+)$/.exec(parts[1] as string);
  if (!m) return undefined;
  const params = { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  // 壊れた値や範囲外は例外にせず、不一致として扱う。
  if (!isAcceptableParams(params)) return undefined;
  const salt = Buffer.from(parts[2] as string, "base64url");
  const key = Buffer.from(parts[3] as string, "base64url");
  // 長さは hashSecret が決める固定値。違う行は壊れているので、scrypt を走らせる前に弾く
  // (弾かないと、壊れた行でも最大 128 MiB 分の計算をさせられる)。
  if (salt.length !== SALT_LENGTH || key.length !== KEY_LENGTH) return undefined;
  return { params, salt, key };
}

// 定数時間で比較する。長さが違う場合だけ timingSafeEqual が例外になるので、先に弾く
// (長さはハッシュ形式で決まっていて秘密ではない)。壊れた保存値は false。
export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed) return false;
  const actual = await derive(secret, parsed.salt, parsed.params);
  if (actual.length !== parsed.key.length) return false;
  return timingSafeEqual(actual, parsed.key);
}

// 保存値が検証できる形か(形式・パラメータ・長さが通るか)。通らない値は verifySecret が scrypt を
// 走らせずに false を返すので、ダミーの保存形が本当に scrypt を走らせるかの確認に使う。
export function isVerifiable(stored: string): boolean {
  return parse(stored) !== undefined;
}

// 保存値のパラメータが目標より弱いか。ログイン成功時に、強い値で保存し直すかの判断に使う。
// 壊れた値は false(そもそも検証が通らないので、ここで扱わない)。
export function needsRehash(stored: string, target: ScryptParams = SCRYPT_PARAMS): boolean {
  const parsed = parse(stored);
  if (!parsed) return false;
  const { N, r, p } = parsed.params;
  return N < target.N || r < target.r || p < target.p;
}

export const hashPassword = hashSecret;
export const verifyPassword = verifySecret;
