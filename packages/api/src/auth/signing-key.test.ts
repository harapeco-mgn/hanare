import { describe, expect, it } from "vitest";
import { SIGNING_KEY_CACHE_MS, createSsmSigningKeyProvider, type SsmLike } from "./signing-key";

const KEY_B64 = Buffer.alloc(32, 9).toString("base64");

function fakeSsm(values: Array<string | Error | undefined>) {
  const calls: unknown[] = [];
  const client: SsmLike = {
    send: async (command) => {
      calls.push((command as { input: unknown }).input);
      const v = values[Math.min(calls.length - 1, values.length - 1)];
      if (v instanceof Error) throw v;
      return { Parameter: v === undefined ? undefined : { Value: v } };
    },
  };
  return { client, calls };
}

describe("signing key (SSM)", () => {
  it("パラメータ名と WithDecryption で読み、base64 を鍵(バイト列)に直す", async () => {
    const { client, calls } = fakeSsm([KEY_B64]);
    const get = createSsmSigningKeyProvider({
      paramName: "/hanare/session-key",
      client,
      nowMs: () => 0,
    });
    const key = await get();
    expect(Buffer.from(key)).toEqual(Buffer.alloc(32, 9));
    expect(calls).toEqual([{ Name: "/hanare/session-key", WithDecryption: true }]);
  });

  it("キャッシュ期間内は読み直さず、過ぎたら読み直す", async () => {
    const { client, calls } = fakeSsm([KEY_B64]);
    let now = 1000;
    const get = createSsmSigningKeyProvider({ paramName: "p", client, nowMs: () => now });
    await get();
    now += SIGNING_KEY_CACHE_MS - 1;
    await get();
    expect(calls).toHaveLength(1);
    now += 1;
    await get();
    expect(calls).toHaveLength(2);
  });

  it("同時に呼ばれても読むのは 1 回", async () => {
    const { client, calls } = fakeSsm([KEY_B64]);
    const get = createSsmSigningKeyProvider({ paramName: "p", client, nowMs: () => 0 });
    await Promise.all([get(), get(), get()]);
    expect(calls).toHaveLength(1);
  });

  it("失敗はキャッシュしない(次の呼び出しで読み直す)。エラーに鍵を含めない", async () => {
    const { client, calls } = fakeSsm([new Error("boom"), KEY_B64]);
    const get = createSsmSigningKeyProvider({ paramName: "p", client, nowMs: () => 0 });
    await expect(get()).rejects.toThrow();
    expect(Buffer.from(await get())).toEqual(Buffer.alloc(32, 9));
    expect(calls).toHaveLength(2);
  });

  it("値が無い・短すぎる・base64 でないときは例外(値は出さない)", async () => {
    const short = Buffer.alloc(8, 1).toString("base64");
    for (const v of [undefined, "", short, "!!!not base64!!!"]) {
      const { client } = fakeSsm([v]);
      const get = createSsmSigningKeyProvider({ paramName: "p", client, nowMs: () => 0 });
      const err = await get().catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      if (v) expect((err as Error).message).not.toContain(v);
    }
  });

  it("パラメータ名が空なら、読む前に例外", async () => {
    const { client, calls } = fakeSsm([KEY_B64]);
    const get = createSsmSigningKeyProvider({ paramName: "", client, nowMs: () => 0 });
    await expect(get()).rejects.toThrow("SESSION_KEY_PARAM");
    expect(calls).toHaveLength(0);
  });
});
