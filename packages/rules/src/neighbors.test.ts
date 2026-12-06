import { describe, expect, it } from "vitest";
import { GREENHOUSE, neighborsOf } from "./index";

describe("neighborsOf", () => {
  it("距離1は左右、端では範囲外を返さない", () => {
    expect(neighborsOf(3, 1)).toEqual([2, 4]);
    expect(neighborsOf(0, 1)).toEqual([1]);
    expect(neighborsOf(7, 1)).toEqual([6]);
  });

  it("距離2以上も数えられる", () => {
    expect(neighborsOf(3, 2)).toEqual([1, 5]);
    expect(neighborsOf(6, 2)).toEqual([4]);
    expect(neighborsOf(0, 8)).toEqual([]);
  });

  it("温室は区画の並びに含めない", () => {
    expect(neighborsOf(GREENHOUSE, 1)).toEqual([]);
    expect(neighborsOf(7, 1)).not.toContain(GREENHOUSE);
  });

  it("不正な引数は空", () => {
    expect(neighborsOf(-1, 1)).toEqual([]);
    expect(neighborsOf(1.5, 1)).toEqual([]);
    expect(neighborsOf(3, 0)).toEqual([]);
    expect(neighborsOf(3, 1.5)).toEqual([]);
  });
});
