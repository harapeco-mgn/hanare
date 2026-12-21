import { describe, expect, it } from "vitest";
import { STAGES } from "@hanare/rules";
import {
  AGAIN_DELAY_MS,
  CLEARED_DELAY_MS,
  darkness,
  resultAppearsAt,
  resultTiming,
} from "./blackout";
import { headingOf, resultText } from "./result";
import { allTexts, texts } from "./texts";

describe("規定人数に達した終わり", () => {
  it("暗くならない(いつでも 0)。動きを減らす設定でも同じ", () => {
    for (const t of [0, 100, 600, 2000, 10_000]) {
      expect(darkness("cleared", t, false)).toBe(0);
      expect(darkness("cleared", t, true)).toBe(0);
    }
    expect(darkness("timeout", 5000, false)).toBeGreaterThan(0);
  });

  it("結果は短い間のあとに出て、少し経つと次へ進める", () => {
    expect(resultAppearsAt("cleared", false)).toBe(CLEARED_DELAY_MS);
    expect(resultAppearsAt("cleared", true)).toBe(0);
    expect(resultTiming("cleared", CLEARED_DELAY_MS - 1, false).visible).toBe(false);
    expect(resultTiming("cleared", CLEARED_DELAY_MS, false)).toEqual({
      visible: true,
      againEnabled: false,
    });
    expect(resultTiming("cleared", CLEARED_DELAY_MS + AGAIN_DELAY_MS, false).againEnabled).toBe(
      true,
    );
    expect(resultTiming("cleared", 0, true).visible).toBe(true);
  });

  it("結果の文: 「おつかれさま」だけ。本文もベストも出さない", () => {
    expect(headingOf("cleared")).toBe("おつかれさま");
    const text = resultText("cleared", STAGES.line8.clearAt as number, {
      best: null,
      improved: false,
    });
    expect(text.heading).toBe(texts.endCleared);
    expect(text.body).toBeNull();
    expect(text.best).toBeNull();
    expect(text.bestUpdated).toBeNull();
    expect(text.served).toBe(texts.served(15));
  });

  it("ステージに関わる文言に、「隣」「水」「しずく」も、規定人数などの説明もない", () => {
    // 禁止語そのものの検査は pnpm check:harness が行う。ここでは画面に出さない言葉だけを見る。
    const words = ["隣", "水", "しずく"];
    const mine = [
      texts.endCleared,
      texts.stageName(1),
      texts.clearedMark,
      texts.clearedLabel,
      texts.next,
      texts.toAttack,
      texts.toTitle,
    ];
    for (const t of [...mine, ...allTexts()]) for (const w of words) expect(t).not.toContain(w);
    for (const t of mine) expect(t).not.toMatch(/ルール|規定|人数|目標|クリア条件/);
  });
});
