import { describe, expect, it } from "vitest";
import { resultText } from "./result";

const none = { best: null, improved: false };

describe("結果の文", () => {
  it("隣り合いは見出しだけで、本文なし", () => {
    const r = resultText("turned", 12, none);
    expect(r.heading).toBe("……");
    expect(r.body).toBeNull();
  });

  it("時間切れと使い切りの本文", () => {
    expect(resultText("timeout", 1, none)).toMatchObject({
      heading: "時間切れ",
      body: "待ちくたびれて帰ってしまった",
    });
    expect(resultText("exhausted", 0, none)).toMatchObject({
      heading: "苦情",
      body: "みんな帰ってしまった",
    });
  });

  it("摘み終えた人の数(0・1・12)", () => {
    expect(resultText("timeout", 0, none).served).toBe("摘み終えた人 0人");
    expect(resultText("timeout", 1, none).served).toBe("摘み終えた人 1人");
    expect(resultText("timeout", 12, none).served).toBe("摘み終えた人 12人");
  });

  it("ベストと更新の文字(更新したときだけ)", () => {
    expect(resultText("turned", 3, none)).toMatchObject({ best: null, bestUpdated: null });
    expect(resultText("turned", 3, { best: 3, improved: false })).toMatchObject({
      best: "ベスト 3人",
      bestUpdated: null,
    });
    expect(resultText("turned", 5, { best: 5, improved: true })).toMatchObject({
      best: "ベスト 5人",
      bestUpdated: "ベスト更新",
    });
  });
});
