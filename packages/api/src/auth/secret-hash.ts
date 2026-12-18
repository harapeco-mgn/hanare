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
// Lambda はメモリ 256MB 以上を想定する(後で #38/#39 が設定)。登録は 2 回(パスワードと復旧コード)、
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

function parse(stored: string): { params: ScryptParams; salt: Buffer; key: Buffer } | undefined {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== PREFIX) return undefined;
  const m = /^N=(\d+),r=(\d+),p=(\d+)$/.exec(parts[1] as string);
  if (!m) return undefined;
  const params = { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  // N は 2 のべき乗(scrypt の要件)。壊れた値で例外にせず、不一致として扱う。
  if (params.N < 2 || (params.N & (params.N - 1)) !== 0 || params.r < 1 || params.p < 1) {
    return undefined;
  }
  const salt = Buffer.from(parts[2] as string, "base64url");
  const key = Buffer.from(parts[3] as string, "base64url");
  if (salt.length === 0 || key.length === 0) return undefined;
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

export const hashPassword = hashSecret;
export const verifyPassword = verifySecret;
