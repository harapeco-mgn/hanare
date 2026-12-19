import { describe, expect, it } from "vitest";
import { upcoming, type VisitorKind } from "@hanare/rules";
import { Session } from "./session";
import { allTexts } from "./texts";
import { buildView } from "./view";

function seedWhere(pred: (s: Session) => boolean): number {
  for (let seed = 0; seed < 2000; seed++) if (pred(new Session(seed))) return seed;
  throw new Error("見つからない");
}
const kindOf = (s: Session) => s.state.reception.kind;

/** 離れた区画へ置き続けて、受付に指定の種類が来た状態まで進める(中盤の人は序盤には来ない)。 */
function reach(kind: VisitorKind): Session {
  for (let seed = 0; seed < 300; seed++) {
    const s = new Session(seed);
    for (let n = 0; n < 40 && s.state.ended === null && kindOf(s) !== kind; n++) {
      const free = [0, 2, 4, 6, 8, 1, 3, 5, 7].find(
        (i) =>
          s.state.occupancy[i] === null &&
          (i === 8 || [i - 1, i + 1].every((j) => j < 0 || j > 7 || s.state.occupancy[j] === null)),
      );
      if (free === undefined) s.wait();
      else s.place(free);
    }
    if (s.state.ended === null && kindOf(s) === kind) return s;
  }
  throw new Error("見つからない");
}

describe("頭上の表示と受付", () => {
  const cases: [VisitorKind, string][] = [
    ["student", "あと1"],
    ["worker", "あと3"],
    ["elder", "あと5"],
    ["hanami", "あと4"],
    ["careful", "あと3"],
    ["phone", "35%"],
    ["scroll", "20%"],
  ];

  it.each(cases)("案内直後、%s は「%s」と、経過0ターン", (kind, label) => {
    const s = reach(kind);
    expect(buildView(s, 1).reception).toEqual({ kind, label });
    const free = s.state.occupancy.findIndex((o) => o === null);
    s.place(free);
    const slot = buildView(s, 1).slots[free];
    expect(slot?.kind).toBe(kind);
    expect(slot?.badge).toEqual({ upper: label, lower: "0ターン" });
  });

  it("ターンが進むと残りが減り、経過が増える(サラリーマン:あと3・0 → あと2・1)", () => {
    const seed = seedWhere(
      (s) =>
        kindOf(s) === "worker" && ["worker", "elder"].includes(upcoming(s.state)[0]?.kind ?? ""),
    );
    const s = new Session(seed);
    s.place(0);
    s.place(6);
    expect(buildView(s, 1).slots[0]?.badge).toEqual({ upper: "あと2", lower: "1ターン" });
    s.wait();
    expect(buildView(s, 1).slots[0]?.badge).toEqual({ upper: "あと1", lower: "2ターン" });
  });

  it("空きの区画には何も出ない", () => {
    const view = buildView(new Session(1), 1);
    expect(view.slots).toHaveLength(9);
    for (const slot of view.slots) {
      expect(slot.kind).toBeNull();
      expect(slot.badge).toBeNull();
      expect(slot.turned).toBe(false);
    }
  });

  it("種1:受付と次の3人は、先読みと一致し、案内で1人ずつ繰り上がり、待たせるでは変わらない", () => {
    const s = new Session(1);
    const first = buildView(s, 1);
    expect(first.upcoming).toHaveLength(3);
    expect(first.upcoming.map((p) => p.kind)).toEqual(upcoming(s.state).map((v) => v.kind));
    s.wait();
    const afterWait = buildView(s, 1);
    expect(afterWait.reception).toEqual(first.reception);
    expect(afterWait.upcoming).toEqual(first.upcoming);
    s.place(0);
    const afterPlace = buildView(s, 1);
    expect(afterPlace.reception).toEqual(first.upcoming[0]);
    expect(afterPlace.upcoming.slice(0, 2)).toEqual(first.upcoming.slice(1, 3));
  });

  it("ゴールデン値:種2の最初の受付と次の3人(Python で抽選を再実装して求めた値)", () => {
    const view = buildView(new Session(2), 1);
    expect(view.reception).toEqual({ kind: "student", label: "あと1" });
    expect(view.upcoming).toEqual([
      { kind: "worker", label: "あと3" },
      { kind: "elder", label: "あと5" },
      { kind: "student", label: "あと1" },
    ]);
  });
});

describe("押せる・押せない", () => {
  it("空きなら、隣に人がいる区画でも押せる", () => {
    const s = new Session(seedWhere((x) => kindOf(x) === "elder"));
    s.place(3);
    const view = buildView(s, 1);
    expect(view.slots[2]?.pressable).toBe(true);
    expect(view.slots[4]?.pressable).toBe(true);
    expect(view.slots[3]?.pressable).toBe(false);
    expect(view.slots[8]?.pressable).toBe(true);
    expect(view.waitPressable).toBe(true);
  });

  it("終了後は、区画も待たせるも押せない", () => {
    const s = new Session(1);
    s.timeout();
    const view = buildView(s, 0);
    expect(view.slots.every((x) => !x.pressable)).toBe(true);
    expect(view.waitPressable).toBe(false);
  });

  it("待たせるの表示は残り回数を出し、使うと減る", () => {
    const s = new Session(1);
    expect(buildView(s, 1).waitLabel).toBe("待たせる(あと3回)");
    s.wait();
    expect(buildView(s, 1).waitLabel).toBe("待たせる(あと2回)");
  });
});

describe("終了時の表示", () => {
  it("時間切れは「時間切れ」で、誰も振り向かない", () => {
    const s = new Session(seedWhere((x) => kindOf(x) === "elder"));
    s.place(2);
    s.timeout();
    const view = buildView(s, 0);
    expect(view.ended).toEqual({
      reason: "timeout",
      heading: "時間切れ",
      served: "摘み終えた人 0人",
    });
    expect(view.slots.some((x) => x.turned)).toBe(false);
  });

  it("待たせるの使い切りは「苦情」で、誰も振り向かない", () => {
    const s = new Session(1);
    s.wait();
    s.wait();
    s.wait();
    const view = buildView(s, 1);
    expect(view.ended?.reason).toBe("exhausted");
    expect(view.ended?.heading).toBe("苦情");
    expect(view.slots.some((x) => x.turned)).toBe(false);
  });

  it("隣り合いは「……」で、振り向くのは先にいた人(turnedSlot)だけ", () => {
    const seed = seedWhere((s) => kindOf(s) === "elder" && upcoming(s.state)[0]?.kind === "elder");
    const s = new Session(seed);
    s.place(3);
    s.place(4); // 案内した人は4番、振り向くのは3番
    const view = buildView(s, 1);
    expect(s.state.ended).toEqual({ reason: "turned", turnedSlot: 3 });
    expect(view.ended?.heading).toBe("……");
    expect(view.slots.filter((x) => x.turned).map((x) => x.slot)).toEqual([3]);
    expect(view.slots[4]?.turned).toBe(false);
  });

  it("先にいた人が正面になるまで、turned は偽(終了の入力停止は案内の瞬間のまま)", () => {
    const seed = seedWhere((s) => kindOf(s) === "elder" && upcoming(s.state)[0]?.kind === "elder");
    const s = new Session(seed);
    s.place(3);
    s.place(4);
    for (const pose of ["side", "shrug"] as const) {
      const view = buildView(s, 1, pose);
      expect(view.slots.some((x) => x.turned)).toBe(false);
      expect(view.ended?.reason).toBe("turned");
      expect(view.slots.every((x) => !x.pressable)).toBe(true);
      expect(view.waitPressable).toBe(false);
    }
    expect(buildView(s, 1, "front").slots[3]?.turned).toBe(true);
  });

  it("終了前は ended が無い", () => {
    expect(buildView(new Session(1), 1).ended).toBeNull();
  });

  it("制限時間の割合は、そのまま表示用データに出る", () => {
    expect(buildView(new Session(1), 0.25).timeFraction).toBe(0.25);
  });
});

describe("表現ルール:文字列", () => {
  it("画面に出す全文字列に、避ける語を含まない", () => {
    const strings = allTexts();
    expect(strings.length).toBeGreaterThan(10);
    for (const text of strings) {
      for (const word of ["隣", "水", "しずく"]) expect(text).not.toContain(word);
    }
  });
});
