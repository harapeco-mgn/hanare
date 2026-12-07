import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BestKeeper, bestKey, parseBest, type StorageLike } from "./best";

function fake(initial: Record<string, string> = {}): {
  storage: StorageLike;
  data: Record<string, string>;
  writes: string[];
} {
  const data = { ...initial };
  const writes: string[] = [];
  return {
    data,
    writes,
    storage: {
      getItem: (k) => data[k] ?? null,
      setItem: (k, v) => {
        writes.push(v);
        data[k] = v;
      },
    },
  };
}

describe("ベストの読み込み", () => {
  it("決まった形の整数だけを採用する", () => {
    expect(parseBest("0")).toBe(0);
    expect(parseBest("12")).toBe(12);
    expect(parseBest("999999")).toBe(999999);
  });

  it("壊れた値はベスト無し", () => {
    for (const raw of [
      null,
      undefined,
      "",
      "abc",
      "-1",
      "1.5",
      "1e3",
      "007",
      " 5",
      "5 ",
      "1000000",
      "9".repeat(10000),
      "０５",
      5,
    ]) {
      expect(parseBest(raw)).toBeNull();
    }
  });

  it("任意の文字列で例外を投げず、採用した値は0〜999999の整数", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), (raw) => {
        const v = parseBest(raw);
        if (v !== null) {
          expect(Number.isInteger(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(999999);
        }
      }),
    );
  });

  it("キーは版ごと", () => {
    expect(bestKey(3)).toBe("hanare.best.v3");
  });
});

describe("ベストの更新", () => {
  it("初回は保存し、更新の文字は付けない", () => {
    const f = fake();
    const k = new BestKeeper(f.storage, 1);
    expect(k.best).toBeNull();
    expect(k.submit(4)).toEqual({ best: 4, improved: false });
    expect(f.data["hanare.best.v1"]).toBe("4");
  });

  it("超えたときだけ書き、更新の文字が付く", () => {
    const f = fake({ "hanare.best.v1": "4" });
    const k = new BestKeeper(f.storage, 1);
    expect(k.best).toBe(4);
    expect(k.submit(7)).toEqual({ best: 7, improved: true });
    expect(f.writes).toEqual(["7"]);
  });

  it("同点・低い点・0点は書かない", () => {
    const f = fake({ "hanare.best.v1": "4" });
    const k = new BestKeeper(f.storage, 1);
    expect(k.submit(4)).toEqual({ best: 4, improved: false });
    expect(k.submit(2)).toEqual({ best: 4, improved: false });
    expect(k.submit(0)).toEqual({ best: 4, improved: false });
    const g = fake();
    expect(new BestKeeper(g.storage, 1).submit(0)).toEqual({ best: null, improved: false });
    expect(g.writes).toEqual([]);
  });

  it("書き込みの直前に読み直し、別のタブで増えた値より低ければ書かない", () => {
    const f = fake({ "hanare.best.v1": "3" });
    const k = new BestKeeper(f.storage, 1);
    expect(k.best).toBe(3);
    f.data["hanare.best.v1"] = "9";
    expect(k.submit(5)).toEqual({ best: 9, improved: false });
    expect(f.writes).toEqual([]);
  });

  it("壊れた値はベスト無し扱いで、読むだけでは書き換えない", () => {
    const f = fake({ "hanare.best.v1": "abc" });
    const k = new BestKeeper(f.storage, 1);
    expect(k.best).toBeNull();
    expect(f.writes).toEqual([]);
    expect(k.submit(2)).toEqual({ best: 2, improved: false });
  });

  it("読み書きが投げても例外を出さず、メモリ上のベストを使い続ける", () => {
    const boom: StorageLike = {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
    };
    const k = new BestKeeper(boom, 1);
    expect(k.best).toBeNull();
    expect(k.submit(5)).toEqual({ best: 5, improved: false });
    expect(k.best).toBe(5);
    expect(k.submit(3)).toEqual({ best: 5, improved: false });
    expect(k.submit(8)).toEqual({ best: 8, improved: true });
  });

  it("窓口が無くても同じ", () => {
    const k = new BestKeeper(null, 1);
    expect(k.submit(6)).toEqual({ best: 6, improved: false });
    expect(k.best).toBe(6);
    expect(k.submit(7)).toEqual({ best: 7, improved: true });
  });
});
