import { describe, expect, it } from "vitest";
import { texts } from "./texts";

describe("文字列", () => {
  it("書式の関数は、数を埋めた文字列を返す", () => {
    expect(texts.turnsLeft(3)).toBe("あと3");
    expect(texts.chance(35)).toBe("35%");
    expect(texts.elapsed(2)).toBe("2ターン");
    expect(texts.served(7)).toBe("摘み終えた人 7人");
    expect(texts.waitButton(2)).toBe("待たせる(あと2回)");
  });
});
