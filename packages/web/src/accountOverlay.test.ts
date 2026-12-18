import { describe, expect, it } from "vitest";
import { canClose, trapTarget } from "./accountOverlay";

describe("canClose", () => {
  it("通信中は、どの画面でも閉じない", () => {
    for (const view of ["login", "register", "recover", "code", "user"]) {
      expect(canClose({ busy: true, view })).toBe(false);
    }
  });

  it("通信が終われば閉じられる", () => {
    expect(canClose({ busy: false, view: "login" })).toBe(true);
    expect(canClose({ busy: false, view: "user" })).toBe(true);
  });

  it("復旧コードの表示中は、通信中でなくても閉じない", () => {
    expect(canClose({ busy: false, view: "code" })).toBe(false);
  });
});

describe("trapTarget", () => {
  it("途中の要素では、ブラウザに任せる", () => {
    expect(trapTarget(1, 3, false)).toBeNull();
    expect(trapTarget(1, 3, true)).toBeNull();
  });

  it("末尾で Tab なら先頭へ、先頭で Shift+Tab なら末尾へ", () => {
    expect(trapTarget(2, 3, false)).toBe(0);
    expect(trapTarget(0, 3, true)).toBe(2);
  });

  it("覆いの外(-1)にいるときは中へ戻す", () => {
    expect(trapTarget(-1, 3, false)).toBe(0);
    expect(trapTarget(-1, 3, true)).toBe(2);
  });

  it("要素が 1 つなら、そこに留まる", () => {
    expect(trapTarget(0, 1, false)).toBe(0);
    expect(trapTarget(0, 1, true)).toBe(0);
  });

  it("要素が無ければ何もしない", () => {
    expect(trapTarget(-1, 0, false)).toBeNull();
  });
});
