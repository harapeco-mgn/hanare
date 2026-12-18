import { randomBytes, randomInt } from "node:crypto";

// 種は 32bit の符号なし整数。rules 側は `| 0` で 32bit に丸めて使うので、この範囲なら欠けない。
// node:crypto の一様な乱数で作り、先の予測を難しくする。
export function newSeed(): number {
  return randomInt(0, 2 ** 32);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

// ULID(時刻 48bit + 乱数 80bit を Crockford base32 で 26 文字)。時刻は外から渡す。
export function newSessionId(nowMs: number, random: Uint8Array = randomBytes(10)): string {
  let time = "";
  let t = Math.floor(nowMs);
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let bits = 0n;
  for (const b of random) bits = (bits << 8n) | BigInt(b);
  let rand = "";
  for (let i = 0; i < 16; i++) {
    rand = CROCKFORD[Number(bits & 31n)] + rand;
    bits >>= 5n;
  }
  return time + rand;
}
