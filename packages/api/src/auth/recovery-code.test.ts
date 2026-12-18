import { describe, expect, it } from "vitest";
import {
  hashRecoveryCode,
  newRecoveryCode,
  normalizeRecoveryCode,
  verifyRecoveryCode,
} from "./recovery-code";

const FAST = { N: 16, r: 8, p: 1 };

describe("recovery-code", () => {
  it("20 文字を 4 文字ごとにハイフンで区切る", () => {
    expect(newRecoveryCode()).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){4}[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it("乱数から決まる(種を固定して確かめる)", () => {
    const bytes = Uint8Array.from({ length: 20 }, (_, i) => i);
    expect(newRecoveryCode(bytes)).toBe("0123-4567-89AB-CDEF-GHJK");
  });

  it("呼ぶたびに違う", () => {
    expect(newRecoveryCode()).not.toBe(newRecoveryCode());
  });

  it("書き写しの揺れをそろえて照合できる", async () => {
    const code = "ABCD-EFGH-JKMN-PQRS-TV01";
    const h = await hashRecoveryCode(code, FAST);
    expect(await verifyRecoveryCode("abcd efgh jkmn pqrs tvol", h)).toBe(true);
    expect(await verifyRecoveryCode("ABCD-EFGH-JKMN-PQRS-TV02", h)).toBe(false);
    expect(normalizeRecoveryCode("o-I-l")).toBe("011");
  });
});
