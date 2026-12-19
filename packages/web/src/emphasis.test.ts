import { describe, expect, it } from "vitest";
import { isBluish, isPurplishGray } from "./color";
import { DOT_COUNT } from "./effects";
import {
  EMPHASIS_COLOR,
  EMPHASIS_WEIGHT,
  PULSE_AT_MS,
  PULSE_MS,
  bubbleLook,
  emphasisFor,
} from "./emphasis";

describe("振り向きの強調の決め方", () => {
  it("動きを減らさないときは、色と太さに加えて脈動を使う", () => {
    expect(emphasisFor(false)).toEqual({
      color: EMPHASIS_COLOR,
      weight: EMPHASIS_WEIGHT,
      pulse: true,
    });
  });

  it("動きを減らす設定のときは、同じ色と太さで、脈動だけを使わない(AC-2)", () => {
    expect(emphasisFor(true)).toEqual({ ...emphasisFor(false), pulse: false });
  });

  it("色は紫がかった灰色で、青系ではない(AC-5)", () => {
    expect(isPurplishGray(EMPHASIS_COLOR)).toBe(true);
    expect(isBluish(EMPHASIS_COLOR)).toBe(false);
  });

  it("縁と点は、元の吹き出し(縁なし・点2)より太い", () => {
    const look = bubbleLook(0, true);
    expect(look.outline).toBeGreaterThan(0);
    expect(look.dotSize).toBeGreaterThan(2);
  });

  it("動きを減らす設定のとき、どの時刻でも見た目が変わらない", () => {
    const base = bubbleLook(0, true);
    for (const t of [-1, 0, PULSE_AT_MS, PULSE_AT_MS + 1, 1000]) {
      expect(bubbleLook(t, true)).toEqual(base);
    }
  });

  it("動きを減らさないとき、点が揃ってからの短いあいだだけ縁が1ドット太る", () => {
    expect(PULSE_AT_MS).toBeGreaterThanOrEqual(DOT_COUNT * 80);
    const base = bubbleLook(0, false);
    expect(bubbleLook(PULSE_AT_MS - 1, false)).toEqual(base);
    expect(bubbleLook(PULSE_AT_MS, false).outline).toBe(base.outline + 1);
    expect(bubbleLook(PULSE_AT_MS + PULSE_MS - 1, false).outline).toBe(base.outline + 1);
    expect(bubbleLook(PULSE_AT_MS + PULSE_MS, false)).toEqual(base);
    expect(bubbleLook(PULSE_AT_MS, false).dotSize).toBe(base.dotSize);
  });
});
