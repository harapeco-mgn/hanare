import { describe, expect, it } from "vitest";
import { ClearKeeper, clearedKey } from "./cleared";
import type { StorageLike } from "./best";

function memoryStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => {
      data[k] = v;
    },
  };
}

describe("クリア済みの記録", () => {
  it("保存の名前は版ごとに分け、ベスト記録とは別の名前", () => {
    expect(clearedKey(1)).toBe("hanare.cleared.v1");
    expect(clearedKey("x")).not.toBe("hanare.best.vx");
  });

  it("印を付けると保存され、次のページでも読める(並びはステージの順)", () => {
    const storage = memoryStorage();
    const a = new ClearKeeper(storage, 7);
    expect(a.cleared.size).toBe(0);
    a.mark("ring6");
    a.mark("line8");
    expect(storage.data["hanare.cleared.v7"]).toBe("line8,ring6");
    const b = new ClearKeeper(storage, 7);
    expect([...b.cleared]).toEqual(["line8", "ring6"]);
    expect(new ClearKeeper(storage, 8).cleared.size).toBe(0);
  });

  it("同じステージを何度クリアしても 1 つ", () => {
    const storage = memoryStorage();
    const k = new ClearKeeper(storage, 1);
    k.mark("line5");
    k.mark("line5");
    expect(storage.data["hanare.cleared.v1"]).toBe("line5");
  });

  it("保存先がない・壊れていても例外を出さず、そのページの間はメモリで覚える", () => {
    const none = new ClearKeeper(null, 1);
    none.mark("line8");
    expect([...none.cleared]).toEqual(["line8"]);
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
    };
    const k = new ClearKeeper(broken, 1);
    expect(k.cleared.size).toBe(0);
    k.mark("line5");
    expect([...k.cleared]).toEqual(["line5"]);
  });

  it("壊れた保存値は無視する", () => {
    const k = new ClearKeeper(memoryStorage({ "hanare.cleared.v1": "{[}" }), 1);
    expect(k.cleared.size).toBe(0);
  });
});
