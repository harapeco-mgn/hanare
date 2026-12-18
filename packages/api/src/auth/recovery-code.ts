import { randomBytes } from "node:crypto";
import { hashSecret, verifySecret, type ScryptParams } from "./secret-hash";

// 復旧コード: Crockford base32(紛らわしい I L O U を使わない)を 20 文字 = 100 ビット、
// 4 文字ごとにハイフン区切り(例: ABCD-EFGH-JKMN-PQRS-TVWX)。人が書き写しやすい形。
// 100 ビットは総当たりできないので、ハッシュは SHA-256 でも足りるが、
// ソルト・パラメータ入りの保存形とテスト済みの比較(timingSafeEqual)を使い回せるので scrypt にする。
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const RECOVERY_CODE_LENGTH = 20;

export function newRecoveryCode(random: Uint8Array = randomBytes(RECOVERY_CODE_LENGTH)): string {
  let out = "";
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i++) {
    // 256 は 32 で割り切れるので偏らない。
    out += ALPHABET[(random[i] as number) % 32];
    if (i % 4 === 3 && i !== RECOVERY_CODE_LENGTH - 1) out += "-";
  }
  return out;
}

// 書き写しの揺れ(小文字・ハイフン・空白・I/L/O)をそろえる。保存・照合はこの形で行う。
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
}

export function hashRecoveryCode(code: string, params?: ScryptParams): Promise<string> {
  return hashSecret(normalizeRecoveryCode(code), params);
}

export function verifyRecoveryCode(code: string, stored: string): Promise<boolean> {
  return verifySecret(normalizeRecoveryCode(code), stored);
}
