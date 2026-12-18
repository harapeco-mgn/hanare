// 秘密の値をログに出さないための出力口。API のコードはここ経由でだけ書き出す。
//
// キー名のマスク方針:
// - 長い語(password / secret / token など)は部分一致で伏せる。
// - 短い語(pw / pin / key / auth / session)は誤爆が多い(shipping など)ので、
//   camelCase を snake_case に直したうえで「_ 区切りの 1 語」として一致したときだけ伏せる。
// - 運用に要る識別子・順位のキー(session_id / rank_key / name_key / user_id)は秘密ではないので
//   例外として通す。session_id は推測されても単独で操作できない ID
//   (記録の提出にはログインと、遊び始めの応答にしか載らない種で再生した有効な記録が要る。秘密はトークン側)。
//   これ以外の *_key や session_* は、迷ったら伏せる側に倒している(過剰でも困らない)。
const SECRET_LONG =
  /pass(word|wd)?|recover|hash|secret|token|cookie|authorization|credential|salt|signature|api.?key|private.?key|access.?key|bearer|jwt|otp/i;
const SECRET_WORDS = new Set(["pw", "pin", "key", "auth", "session"]);
const SAFE_KEYS = new Set(["session_id", "rank_key", "name_key", "user_id"]);

function isSecretKey(key: string): boolean {
  const snake = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  if (SAFE_KEYS.has(snake)) return false;
  if (SECRET_LONG.test(key)) return true;
  return snake.split(/[^a-z0-9]+/).some((w) => SECRET_WORDS.has(w));
}

export const REDACTED = "[redacted]";

export type LogSink = (line: string) => void;

function scrub(value: unknown, depth: number): unknown {
  if (depth > 5) return REDACTED;
  // JSON.stringify は BigInt で例外になる。ログ出力で落ちないよう文字列にする。
  if (typeof value === "bigint") return value.toString();
  // Error は message を出さない。不正な JSON の SyntaxError などは本文(パスワードを含みうる)を
  // message に抱えるため、値ベースでは伏せきれない。name と(あれば)code だけで原因は追える。
  if (value instanceof Error) {
    const code = (value as { code?: unknown }).code;
    return typeof code === "string" || typeof code === "number"
      ? { name: value.name, code }
      : { name: value.name };
  }
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = isSecretKey(k) ? REDACTED : scrub(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function logEvent(
  sink: LogSink,
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
): void {
  sink(JSON.stringify({ ...(scrub(fields, 0) as Record<string, unknown>), level, event }));
}
