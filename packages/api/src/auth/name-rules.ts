import { toNameKey, InvalidNameError } from "../db/users";

export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 12;
export const PASSWORD_MIN = 8;
// 巨大な入力で scrypt に重い仕事をさせないための上限。
export const PASSWORD_MAX = 128;

export type NameProblem = "invalid_name" | "name_not_allowed";

// 見た目が同じ別名を作れる文字: 異体字セレクタ、ハングルフィラー、点字空白、私用領域、
// 孤立サロゲート、制御・書式(ゼロ幅など)、未割り当て、行・段落区切り。
const LOOKALIKE = /[\p{Variation_Selector}\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}ᅟᅠㅤﾠ⠀]/u;
// 通常の半角空白以外の空白(全角空白など)。
const ODD_SPACE = /(?! )\s/u;

export function codePointLength(s: string): number {
  return [...s].length;
}

// 不適切な言葉の一覧(環境変数 NAME_BLOCKLIST、カンマ区切り)。語はリポジトリに置かない。
// 未設定なら空(弾かない)。比較用に NFKC + 小文字化しておく。
export function parseBlocklist(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((w) => w.normalize("NFKC").toLowerCase().trim())
    .filter((w) => w !== "");
}

export function isBlocked(displayName: string, blocklist: readonly string[]): boolean {
  const folded = displayName.normalize("NFKC").toLowerCase();
  const squeezed = folded.replace(/\s/g, "");
  return blocklist.some((w) => folded.includes(w) || squeezed.includes(w.replace(/\s/g, "")));
}

// 表示名そのものを検査する(DB 層の toNameKey は NFKC 後の長さ 50 までの歯止めでしかない)。
// 通れば、前後の空白を落とした表示名を返す。
export function validateDisplayName(
  raw: unknown,
  blocklist: readonly string[],
): { ok: true; name: string } | { ok: false; problem: NameProblem } {
  if (typeof raw !== "string") return { ok: false, problem: "invalid_name" };
  const name = raw.trim();
  const len = codePointLength(name);
  if (len < DISPLAY_NAME_MIN || len > DISPLAY_NAME_MAX)
    return { ok: false, problem: "invalid_name" };
  const folded = name.normalize("NFKC");
  if (
    LOOKALIKE.test(name) ||
    LOOKALIKE.test(folded) ||
    ODD_SPACE.test(name) ||
    /\s{2,}/u.test(folded)
  ) {
    return { ok: false, problem: "invalid_name" };
  }
  try {
    toNameKey(name);
  } catch (e) {
    if (e instanceof InvalidNameError) return { ok: false, problem: "invalid_name" };
    throw e;
  }
  if (isBlocked(name, blocklist)) return { ok: false, problem: "name_not_allowed" };
  return { ok: true, name };
}

export function validatePassword(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const len = codePointLength(raw);
  return len >= PASSWORD_MIN && len <= PASSWORD_MAX;
}
