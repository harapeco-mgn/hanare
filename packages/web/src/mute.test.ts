import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MuteKeeper, muteButtonView, muteKey, parseMute } from "./mute";
import type { StorageLike } from "./best";

describe("muteKey / parseMute", () => {
  it("名前は版を含まない固定の文字列", () => {
    expect(muteKey()).toBe("hanare.mute.v1");
  });

  it("'1' と '0' だけを採用する", () => {
    expect(parseMute("1")).toBe(true);
    expect(parseMute("0")).toBe(false);
  });

  it("それ以外は null", () => {
    const bad: unknown[] = [
      "",
      "true",
      "01",
      "1 ",
      " 1",
      "2",
      "\n1",
      null,
      undefined,
      1,
      0,
      true,
      [],
      ["1"],
      {},
      { toString: () => "1" },
      "1".repeat(100000),
    ];
    for (const raw of bad) expect(parseMute(raw)).toBeNull();
    fc.assert(
      fc.property(
        fc.string().filter((s) => s !== "1" && s !== "0"),
        (s) => parseMute(s) === null,
      ),
      { numRuns: 100 },
    );
  });
});

function fake(initial?: string): { storage: StorageLike; writes: [string, string][] } {
  const data: Record<string, string> = initial === undefined ? {} : { [muteKey()]: initial };
  const writes: [string, string][] = [];
  return {
    writes,
    storage: {
      getItem: (k) => data[k] ?? null,
      setItem: (k, v) => {
        writes.push([k, v]);
        data[k] = v;
      },
    },
  };
}

describe("MuteKeeper", () => {
  it("既定は音あり。保存値があればそれ", () => {
    expect(new MuteKeeper(fake().storage).muted).toBe(false);
    expect(new MuteKeeper(fake("1").storage).muted).toBe(true);
    expect(new MuteKeeper(fake("0").storage).muted).toBe(false);
    expect(new MuteKeeper(fake("yes").storage).muted).toBe(false);
  });

  it("toggle() で反転して、'1' か '0' を書く", () => {
    const { storage, writes } = fake();
    const keeper = new MuteKeeper(storage);
    expect(keeper.toggle()).toBe(true);
    expect(keeper.toggle()).toBe(false);
    expect(writes).toEqual([
      ["hanare.mute.v1", "1"],
      ["hanare.mute.v1", "0"],
    ]);
    expect(new MuteKeeper(storage).muted).toBe(false);
  });

  it("窓口が無くても、そのページの間は覚える", () => {
    const keeper = new MuteKeeper(null);
    expect(keeper.muted).toBe(false);
    expect(keeper.toggle()).toBe(true);
    expect(keeper.muted).toBe(true);
  });

  it("読み書きが例外でも外へ出さず、メモリで覚える", () => {
    const boom: StorageLike = {
      getItem: () => {
        throw new Error("x");
      },
      setItem: () => {
        throw new Error("x");
      },
    };
    const keeper = new MuteKeeper(boom);
    expect(keeper.muted).toBe(false);
    expect(keeper.toggle()).toBe(true);
    expect(keeper.muted).toBe(true);
    expect(keeper.toggle()).toBe(false);
  });
});

describe("muteButtonView", () => {
  const labels = { soundOn: "音あり", soundOff: "音なし", soundLabel: "音を止める" };

  it("音なしのとき、文字は音なし・aria-pressed は true", () => {
    expect(muteButtonView(true, labels)).toEqual({
      text: "音なし",
      label: "音を止める",
      pressed: "true",
    });
  });

  it("音ありのとき、文字は音あり・aria-pressed は false", () => {
    expect(muteButtonView(false, labels)).toEqual({
      text: "音あり",
      label: "音を止める",
      pressed: "false",
    });
  });
});
