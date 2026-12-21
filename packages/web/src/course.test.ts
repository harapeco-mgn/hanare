import { describe, expect, it } from "vitest";
import { STAGE_IDS } from "@hanare/rules";
import { LAYOUTS, DEFAULT_LAYOUT } from "./layout";
import {
  ATTACK,
  clearedStage,
  layoutOfMode,
  nextAfterEnd,
  nextStage,
  parseCleared,
  sameMode,
  stageButtons,
  stageMode,
  stageNumber,
  stageOfMode,
} from "./course";

describe("遊び方とステージの順", () => {
  it("ステージは 1 → 2 → 3 の順に進み、最後の次はない", () => {
    expect(nextStage("unknown" as never)).toBeNull();
    expect(nextStage("line8")).toBe("line5");
    expect(nextStage("line5")).toBe("ring6");
    expect(nextStage("ring6")).toBeNull();
    expect(STAGE_IDS.map(stageNumber)).toEqual([1, 2, 3]);
  });

  it("スコアアタックはステージを持たず、従来の配置", () => {
    expect(stageOfMode(ATTACK)).toBeUndefined();
    expect(layoutOfMode(ATTACK)).toBe(DEFAULT_LAYOUT);
    for (const id of STAGE_IDS) {
      expect(stageOfMode(stageMode(id))).toBe(id);
      expect(layoutOfMode(stageMode(id))).toBe(LAYOUTS[id]);
    }
  });

  it("同じ遊び方かの判定", () => {
    expect(sameMode(ATTACK, ATTACK)).toBe(true);
    expect(sameMode(stageMode("line5"), stageMode("line5"))).toBe(true);
    expect(sameMode(stageMode("line5"), stageMode("ring6"))).toBe(false);
    expect(sameMode(ATTACK, stageMode("line8"))).toBe(false);
  });

  it("クリアしたステージにだけ、次のステージがある", () => {
    expect(nextAfterEnd(stageMode("line8"), "cleared")).toEqual(stageMode("line5"));
    expect(nextAfterEnd(stageMode("line5"), "cleared")).toEqual(stageMode("ring6"));
    expect(nextAfterEnd(stageMode("ring6"), "cleared")).toBeNull();
  });

  it("クリア以外の終わり方では、次へ進めない", () => {
    for (const reason of ["turned", "timeout", "exhausted", null] as const) {
      for (const id of STAGE_IDS) expect(nextAfterEnd(stageMode(id), reason)).toBeNull();
    }
  });

  it("スコアアタックには次がない(クリアで終わらないので、理由が来ても進めない)", () => {
    expect(nextAfterEnd(ATTACK, "cleared")).toBeNull();
    expect(clearedStage(ATTACK, "cleared")).toBeNull();
    expect(clearedStage(stageMode("line5"), "cleared")).toBe("line5");
    expect(clearedStage(stageMode("line5"), "timeout")).toBeNull();
  });
});

describe("タイトルのステージ選び", () => {
  it("3 つ並び、名前は数字だけ(説明を書かない)。クリア済みだけ印が付く", () => {
    const none = stageButtons(new Set());
    expect(none.map((b) => b.text)).toEqual(["ステージ 1", "ステージ 2", "ステージ 3"]);
    expect(none.map((b) => b.stage)).toEqual([...STAGE_IDS]);
    const some = stageButtons(new Set(["line5"]));
    expect(some.map((b) => b.text)).toEqual(["ステージ 1", "ステージ 2 済", "ステージ 3"]);
    expect(some[1]?.label).toBe("ステージ 2 クリア済み");
    expect(some[0]?.label).toBe("ステージ 1");
  });

  it("保存された文字列から、知っているステージだけを読む", () => {
    expect([...parseCleared("line8,ring6")]).toEqual(["line8", "ring6"]);
    expect([...parseCleared("line8,nope,,__proto__")]).toEqual(["line8"]);
    expect(parseCleared(null).size).toBe(0);
    expect(parseCleared(42).size).toBe(0);
    expect(parseCleared("line8,".repeat(20)).size).toBe(0);
  });
});
