import { describe, expect, it } from "vitest";
import { upcoming } from "@hanare/rules";
import type { Painter, Point, TextStyle } from "./painter";
import { renderHud, renderScene } from "./scene";
import { Session } from "./session";
import type { Sprite } from "./sprite";
import { sprites } from "./sprites";
import { buildView } from "./view";

type Call =
  | { t: "polygon"; points: readonly Point[]; color: string }
  | { t: "sprite"; sprite: Sprite; x: number; y: number }
  | { t: "text"; text: string; x: number; y: number; style: TextStyle };

function recorder(): { painter: Painter; calls: Call[] } {
  const calls: Call[] = [];
  const painter: Painter = {
    polygon: (points, color) => calls.push({ t: "polygon", points, color }),
    sprite: (sprite, x, y) => calls.push({ t: "sprite", sprite, x, y }),
    text: (text, x, y, style) => calls.push({ t: "text", text, x, y, style }),
  };
  return { painter, calls };
}

function scene(session: Session, fraction = 1): Call[] {
  const r = recorder();
  renderScene(r.painter, buildView(session, fraction));
  return r.calls;
}

// 区画 i の横の範囲は [8+32i, 40+32i)、温室は [280, 312)
const inSlot = (c: Call, left: number): boolean => {
  if (c.t === "polygon") return c.points[0]?.x === left && c.points[1]?.x === left + 32;
  if (c.t === "sprite") return c.x >= left && c.x < left + 32;
  return false;
};

function seedWhere(pred: (s: Session) => boolean): number {
  for (let seed = 0; seed < 2000; seed++) if (pred(new Session(seed))) return seed;
  throw new Error("見つからない");
}

describe("描画の順序", () => {
  const seed = seedWhere((s) => s.state.reception.kind === "worker");

  it("1つの区画は、地面 → 奥の花 → 人 → 手前の花(足元を隠す)の順", () => {
    const s = new Session(seed);
    s.place(2);
    const calls = scene(s).filter((c) => inSlot(c, 72));
    const person = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.side.worker);
    const ground = calls.findIndex((c) => c.t === "polygon");
    const grass = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.grass);
    const flowers = calls
      .map((c, i) => (c.t === "sprite" && c.sprite === sprites.flowers.cosmos ? i : -1))
      .filter((i) => i >= 0);
    expect(ground).toBe(0);
    expect(person).toBeGreaterThan(ground);
    expect(grass).toBeGreaterThan(person);
    expect(flowers.some((i) => i > ground && i < person)).toBe(true);
    expect(flowers.some((i) => i > grass)).toBe(true);
    expect(flowers.every((i) => i !== person)).toBe(true);
  });

  it("人の足元は、手前の草の中に入っている", () => {
    const s = new Session(seed);
    s.place(0);
    const calls = scene(s);
    const person = calls.find((c) => c.t === "sprite" && c.sprite === sprites.side.worker);
    const grass = calls.find((c) => c.t === "sprite" && c.sprite === sprites.grass);
    if (person?.t !== "sprite" || grass?.t !== "sprite") throw new Error("描かれていない");
    // 絵の足元(28行目)は、草の上の縁(3〜6行目)より下で、草の中に収まる
    expect(person.y + 28).toBeGreaterThanOrEqual(grass.y + 6);
    expect(person.y + 28).toBeLessThan(grass.y + 14);
    // 頭は草より上に出ている
    expect(person.y + 5).toBeLessThan(grass.y);
  });

  it("花は区画ごとに、左からチューリップ、たんぽぽ、コスモス、ひまわりの繰り返し", () => {
    const calls = scene(new Session(seed));
    const expected = [
      sprites.flowers.tulip,
      sprites.flowers.dandelion,
      sprites.flowers.cosmos,
      sprites.flowers.sunflower,
    ];
    for (let i = 0; i < 8; i++) {
      const used = new Set(
        calls
          .filter((c) => inSlot(c, 8 + 32 * i))
          .flatMap((c) => (c.t === "sprite" ? [c.sprite] : []))
          .filter((sp) => Object.values(sprites.flowers).includes(sp)),
      );
      expect([...used]).toEqual([expected[i % 4]]);
    }
  });

  it("温室の中の人も描く。奥の壁と手前の低い壁のあいだに入る", () => {
    const s = new Session(seed);
    s.place(8);
    const calls = scene(s).filter((c) => inSlot(c, 280));
    const house = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.greenhouse);
    const person = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.side.worker);
    const front = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.greenhouseFront);
    expect(house).toBeGreaterThanOrEqual(0);
    expect(person).toBeGreaterThan(house);
    expect(front).toBeGreaterThan(person);
  });

  it("空きの区画には人を描かない", () => {
    const calls = scene(new Session(seed));
    const people = Object.values(sprites.side);
    expect(calls.some((c) => c.t === "sprite" && people.includes(c.sprite))).toBe(false);
  });
});

describe("振り向いた姿", () => {
  it("正面の姿と吹き出しを、案内した人の区画でなく turnedSlot の区画に出す", () => {
    const seed = seedWhere(
      (s) => s.state.reception.kind === "elder" && upcoming(s.state)[0]?.kind === "elder",
    );
    const s = new Session(seed);
    s.place(3);
    s.place(4);
    expect(s.state.ended).toEqual({ reason: "turned", turnedSlot: 3 });
    const calls = scene(s);
    const at = (left: number) => calls.filter((c) => inSlot(c, left));
    const sprs = (list: Call[]) => list.flatMap((c) => (c.t === "sprite" ? [c.sprite] : []));
    // 区画3は [104,136)、区画4は [136,168)
    expect(sprs(at(104))).toContain(sprites.front.elder);
    expect(sprs(at(104))).not.toContain(sprites.side.elder);
    expect(sprs(at(136))).toContain(sprites.side.elder);
    expect(sprs(at(136))).not.toContain(sprites.front.elder);
    const bubbles = calls.filter((c) => c.t === "sprite" && c.sprite === sprites.bubble);
    expect(bubbles).toHaveLength(1);
    const bubble = bubbles[0];
    if (bubble?.t !== "sprite") throw new Error();
    expect(bubble.x + 10).toBe(120); // 区画3の中心
  });

  it("時間切れでは誰も振り向かず、吹き出しも出ない", () => {
    const s = new Session(seedWhere((x) => x.state.reception.kind === "elder"));
    s.place(3);
    s.timeout();
    const calls = scene(s);
    expect(calls.some((c) => c.t === "sprite" && c.sprite === sprites.bubble)).toBe(false);
    expect(
      calls.some((c) => c.t === "sprite" && Object.values(sprites.front).includes(c.sprite)),
    ).toBe(false);
  });
});

describe("頭上の表示", () => {
  it("上段に残り、下段に小さく経過ターンを、人のいる区画の上に置く", () => {
    const s = new Session(seedWhere((x) => x.state.reception.kind === "worker"));
    s.place(1); // 区画1は中心 56
    const texts = scene(s).filter((c) => c.t === "text");
    expect(texts.map((c) => (c.t === "text" ? c.text : ""))).toEqual(["あと3", "0ターン"]);
    const [upper, lower] = texts;
    if (upper?.t !== "text" || lower?.t !== "text") throw new Error();
    expect(upper.x).toBe(56);
    expect(lower.x).toBe(56);
    expect(lower.y).toBeGreaterThan(upper.y);
    expect(lower.style.size).toBeLessThan(upper.style.size);
  });
});

describe("表現ルール:地面の色", () => {
  const groundColors = (calls: Call[]) =>
    calls
      .filter((c) => c.t === "polygon" && c.points[0]?.y === 48)
      .map((c) => (c.t === "polygon" ? c.color : ""));

  it("区画の地面の色は、占有・受付・次の3人・終了に依存しない", () => {
    const empty = new Session(1);
    const busy = new Session(seedWhere((x) => x.state.reception.kind === "elder"));
    busy.place(0);
    busy.place(5);
    const ended = new Session(2);
    ended.place(4);
    ended.timeout();
    const a = groundColors(scene(empty));
    expect(a).toHaveLength(9);
    expect(groundColors(scene(busy))).toEqual(a);
    expect(groundColors(scene(ended))).toEqual(a);
  });

  it("時間の割合によっても変わらない", () => {
    const s = new Session(1);
    expect(groundColors(scene(s, 0))).toEqual(groundColors(scene(s, 1)));
  });
});

describe("受付と次の3人", () => {
  it("受付の人、台、次の3人を描き、ラベルは表示用データと一致する", () => {
    const s = new Session(2);
    const r = recorder();
    renderHud(r.painter, buildView(s, 0.5));
    const kinds = r.calls.flatMap((c) =>
      c.t === "sprite" && Object.values(sprites.side).includes(c.sprite) ? [c.sprite] : [],
    );
    expect(kinds).toEqual([
      sprites.side.student,
      sprites.side.worker,
      sprites.side.elder,
      sprites.side.student,
    ]);
    expect(r.calls.some((c) => c.t === "sprite" && c.sprite === sprites.counter)).toBe(true);
    const words = r.calls.flatMap((c) => (c.t === "text" ? [c.text] : []));
    expect(words).toEqual(["受付", "次に来る人", "あと1", "あと3", "あと5", "あと1"]);
  });

  it("制限時間の帯は、残りの割合に応じた幅で塗る。時間切れでは塗らない", () => {
    const width = (f: number) => {
      const r = recorder();
      renderHud(r.painter, buildView(new Session(2), f));
      const bars = r.calls.filter((c) => c.t === "polygon" && c.points[0]?.y === 64);
      return bars.map((c) =>
        c.t === "polygon" ? (c.points[1]?.x ?? 0) - (c.points[0]?.x ?? 0) : 0,
      );
    };
    expect(width(1)).toEqual([152, 152]);
    expect(width(0.5)).toEqual([152, 76]);
    expect(width(0)).toEqual([152]);
  });
});
