import { describe, expect, it } from "vitest";
import { allTexts, texts } from "./texts";

describe("文字列", () => {
  it("書式の関数は、数を埋めた文字列を返す", () => {
    expect(texts.turnsLeft(3)).toBe("あと3");
    expect(texts.chance(35)).toBe("35%");
    expect(texts.elapsed(2)).toBe("2ターン");
    expect(texts.served(7)).toBe("摘み終えた人 7人");
    expect(texts.waitButton(2)).toBe("待たせる(あと2回)");
    expect(texts.best(5)).toBe("ベスト 5人");
  });

  it("結果・タイトルの文字列", () => {
    expect(texts.bodyTimeout).toBe("待ちくたびれて帰ってしまった");
    expect(texts.bodyExhausted).toBe("みんな帰ってしまった");
    expect(texts.bestUpdated).toBe("ベスト更新");
    expect(texts.titleRuby).toBe("はなればなれ");
    expect(texts.titleSub).toBe("〜男たちの暗黙の了解〜");
    expect(texts.start).toBe("はじめる");
  });

  it("音のボタンの文字は、見える文字と aria-label で固定", () => {
    expect(texts.soundOn).toBe("音あり");
    expect(texts.soundOff).toBe("音なし");
    expect(texts.soundLabel).toBe("音を止める");
    expect(allTexts()).toEqual(expect.arrayContaining(["音あり", "音なし", "音を止める"]));
  });

  it("画面に出す全文字列に、避ける言葉が無い", () => {
    for (const text of allTexts()) {
      for (const word of ["隣", "水", "しずく"]) expect(text, text).not.toContain(word);
    }
    expect(allTexts()).toContain("ベスト更新");
    expect(allTexts()).toContain("ベスト 100人");
  });
});
