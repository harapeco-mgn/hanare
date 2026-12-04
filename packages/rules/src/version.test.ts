import { describe, expect, it } from "vitest";
import { RULE_VERSION } from "./index";

describe("RULE_VERSION", () => {
  it("正の整数である", () => {
    expect(Number.isInteger(RULE_VERSION)).toBe(true);
    expect(RULE_VERSION).toBeGreaterThan(0);
  });
});
