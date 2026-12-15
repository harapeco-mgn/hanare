// 秘密の値をログに出さないための出力口。API のコードはここ経由でだけ書き出す。
const SECRET_KEY = /pass(word)?|recover|hash|secret|token|cookie|authorization|salt|signature/i;

export const REDACTED = "[redacted]";

export type LogSink = (line: string) => void;

function scrub(value: unknown, depth: number): unknown {
  if (depth > 5) return REDACTED;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY.test(k) ? REDACTED : scrub(v, depth + 1);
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
