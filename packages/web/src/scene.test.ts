import { describe, expect, it } from "vitest";
import { upcoming } from "@hanare/rules";
import type { Painter, Point, TextStyle } from "./painter";
import type { Figure } from "./people";
import { EMPHASIS_COLOR, bubbleLook } from "./emphasis";
import { Game } from "./progress";
import { renderHud, renderScene, type SceneFx } from "./scene";
import { Session } from "./session";
import { mirror, type Sprite } from "./sprite";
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

describe("歩きの描画", () => {
  const seed = seedWhere((s) => s.state.reception.kind === "worker");

  function playing(slot: number, reduced = false): Game {
    const g = new Game(() => seed);
    g.start();
    g.place(slot, reduced);
    return g;
  }

  function draw(g: Game, fx?: SceneFx): Call[] {
    const r = recorder();
    const session = g.session as Session;
    renderScene(r.painter, buildView(session, 1), 0, fx ?? { figures: g.figures() });
    return r.calls;
  }

  const indexOfSprite = (calls: Call[], sprite: Sprite): number =>
    calls.findIndex((c) => c.t === "sprite" && c.sprite === sprite);

  it("歩いている人は道の上に、右向きの歩きの絵で、すべての区画より手前に描く", () => {
    const g = playing(5);
    const calls = draw(g);
    const i = indexOfSprite(calls, sprites.walk.worker[0]);
    expect(i).toBeGreaterThan(-1);
    const last = calls.map((c, k) => (c.t === "sprite" && c.sprite === sprites.grass ? k : -1));
    expect(i).toBeGreaterThan(Math.max(...last));
    const walker = calls[i];
    if (walker?.t !== "sprite") throw new Error("絵ではない");
    expect([walker.x, walker.y]).toEqual([0, 79]);
    expect(indexOfSprite(calls, sprites.side.worker)).toBe(-1);
  });

  it("左へ歩く人(flip)は、左右反転した絵で描く。flip がなければ従来の絵", () => {
    const g = playing(5);
    const [base] = g.figures();
    if (base === undefined) throw new Error("人がいない");
    const plain = draw(g, { figures: [base] });
    expect(indexOfSprite(plain, sprites.walk.worker[0])).toBeGreaterThan(-1);
    const flipped = draw(g, { figures: [{ ...base, flip: true }] });
    expect(indexOfSprite(flipped, sprites.walk.worker[0])).toBe(-1);
    const drawn = flipped.find(
      (c) => c.t === "sprite" && c.sprite === mirror(sprites.walk.worker[0]),
    );
    expect(drawn).toBeDefined();
  });

  it("道の色の帯が区画の手前(下)にある", () => {
    const calls = draw(playing(5));
    const road = calls.find((c) => c.t === "polygon" && c.points[0]?.y === 96);
    expect(road).toBeDefined();
  });

  it("頭上の表示は人の位置に付いてくる(歩きの前後で位置が変わり、文言は同じ)", () => {
    const g = playing(5);
    const badge = (calls: Call[]) => calls.filter((c) => c.t === "text");
    const first = badge(draw(g));
    for (let i = 0; i < 4; i++) g.tick(100);
    const later = badge(draw(g));
    expect(first.map((c) => (c.t === "text" ? c.text : ""))).toEqual(
      later.map((c) => (c.t === "text" ? c.text : "")),
    );
    const upper = (calls: Call[]) => calls.find((c) => c.t === "text" && c.text === "あと3");
    const a = upper(first);
    const b = upper(later);
    if (a?.t !== "text" || b?.t !== "text") throw new Error("頭上の表示が無い");
    expect([a.x, a.y]).toEqual([16, 51]);
    expect(b.x).toBeCloseTo(16 + 48, 6); // 400ms で 48 ドット進む
    expect(b.y).toBe(51);
  });

  it("区画に入ってからは、地面 → 奥の花 → 人 → 手前の花の順に戻る", () => {
    const g = playing(0);
    for (let i = 0; i < 4; i++) g.tick(100); // 区画0は258msで着く
    const calls = draw(g).filter((c) => inSlot(c, 8));
    const person = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.side.worker);
    const grass = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.grass);
    expect(person).toBeGreaterThan(0);
    expect(grass).toBeGreaterThan(person);
  });

  it("温室を目指す人も、区画に入る前は手前の道を歩く", () => {
    const calls = draw(playing(8));
    expect(indexOfSprite(calls, sprites.walk.worker[0])).toBeGreaterThan(-1);
  });
});

describe("帰り道の描画", () => {
  const seed = seedWhere((s) => s.state.reception.kind === "worker");
  const base = { kind: "worker" as const, live: false };
  const walker: Figure = {
    ...base,
    slot: 5,
    x: 40,
    y: 79,
    layer: "road",
    look: "walk0",
    live: true,
  };
  const leaver: Figure = { ...base, slot: 1, x: 40, y: 88, layer: "road", look: "leave1" };
  const inside: Figure = { ...base, slot: 2, x: 72, y: 60, layer: "slot", look: "leave0" };

  function draw(figures: readonly Figure[]): Call[] {
    const r = recorder();
    renderScene(r.painter, buildView(new Session(seed), 1), 0, { figures });
    return r.calls;
  }
  const idx = (calls: Call[], sprite: Sprite): number =>
    calls.findIndex((c) => c.t === "sprite" && c.sprite === sprite);

  it("道の上は、歩く人 → 帰る人の順で、すべての区画より手前に描く(配列の順に依らない)", () => {
    for (const figures of [
      [walker, leaver],
      [leaver, walker],
    ]) {
      const calls = draw(figures);
      const w = idx(calls, sprites.walk.worker[0]);
      const l = idx(calls, sprites.leave.worker[1]);
      const lastSlotSprite = Math.max(
        ...calls.map((c, k) => (c.t === "sprite" && c.sprite === sprites.grass ? k : -1)),
      );
      expect(w).toBeGreaterThan(lastSlotSprite);
      expect(l).toBeGreaterThan(w);
    }
  });

  it("区画の中の帰り道の人は、地面 → 奥の花 → 人 → 手前の花の順", () => {
    const calls = draw([inside]).filter((c) => inSlot(c, 72));
    const person = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.leave.worker[0]);
    const grass = calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.grass);
    expect(person).toBeGreaterThan(0);
    expect(grass).toBeGreaterThan(person);
  });

  it("頭上の表示は出ない。文言の一覧も変わらない", () => {
    const calls = draw([walker, leaver, inside]);
    expect(calls.filter((c) => c.t === "text")).toEqual(
      draw([walker]).filter((c) => c.t === "text"),
    );
    const withLeavers = draw([leaver, inside]);
    expect(withLeavers.filter((c) => c.t === "text")).toEqual([]);
  });

  it("帰りの歩きの2コマが、それぞれの絵になる", () => {
    const calls = draw([leaver, { ...leaver, slot: 3, look: "leave0" }]);
    expect(idx(calls, sprites.leave.worker[0])).toBeGreaterThan(-1);
    expect(idx(calls, sprites.leave.worker[1])).toBeGreaterThan(-1);
  });
});

describe("吹き出しのポップと区画のずれ", () => {
  function turnedView(): Session {
    const s = new Session(
      seedWhere((x) => {
        if (x.state.reception.kind !== "elder" || upcoming(x.state)[0]?.kind !== "elder")
          return false;
        return true;
      }),
    );
    s.place(3);
    s.place(4);
    return s;
  }

  it("点を1つずつ出し、いちばん新しい点は大きく描く", () => {
    const s = turnedView();
    const r = recorder();
    renderScene(r.painter, buildView(s, 1), 0, { bubble: { dots: 2, scale: 1.5 } });
    const base = r.calls.filter((c) => c.t === "sprite" && c.sprite === sprites.bubbleBase);
    expect(base).toHaveLength(1);
    expect(r.calls.some((c) => c.t === "sprite" && c.sprite === sprites.bubble)).toBe(false);
    const dots = r.calls.filter((c) => c.t === "polygon" && c.color === "#2b2a35");
    expect(dots).toHaveLength(2);
    const w = (c: Call | undefined): number =>
      c?.t === "polygon" ? (c.points[1]?.x ?? 0) - (c.points[0]?.x ?? 0) : 0;
    expect([w(dots[0]), w(dots[1])]).toEqual([2, 3]);
  });

  it("点が揃って元の大きさなら、完成形の絵を1枚だけ描く", () => {
    const s = turnedView();
    const r = recorder();
    renderScene(r.painter, buildView(s, 1), 0, { bubble: { dots: 3, scale: 1 } });
    expect(r.calls.filter((c) => c.t === "sprite" && c.sprite === sprites.bubble)).toHaveLength(1);
  });

  it("文字は変わらない(点は絵で、文字列を足さない)", () => {
    const s = turnedView();
    const r = recorder();
    renderScene(r.painter, buildView(s, 1), 0, { bubble: { dots: 1, scale: 1.25 } });
    expect(
      r.calls.filter((c) => c.t === "text").map((c) => (c.t === "text" ? c.text : "")),
    ).not.toContain("……");
  });

  it("ずれを指定した区画だけが、そのぶん動いて描かれる", () => {
    const s = new Session(5);
    s.place(2);
    const base = recorder();
    renderScene(base.painter, buildView(s, 1));
    const moved = recorder();
    renderScene(moved.painter, buildView(s, 1), 0, { shifts: { 2: { dx: 1, dy: 1 } } });
    const a = base.calls.find((c) => c.t === "polygon" && c.points[0]?.x === 72);
    const b = moved.calls.find((c) => c.t === "polygon" && c.points[0]?.x === 73);
    if (a?.t !== "polygon" || b?.t !== "polygon") throw new Error("地面が無い");
    expect(b.points[0]?.y).toBe((a.points[0]?.y ?? 0) + 1);
    // 隣の区画は動かない
    expect(moved.calls.some((c) => c.t === "polygon" && c.points[0]?.x === 40)).toBe(true);
    expect(moved.calls.some((c) => c.t === "polygon" && c.points[0]?.x === 41)).toBe(false);
  });
});

describe("振り向きの強調", () => {
  function turned(): Session {
    const s = new Session(
      seedWhere(
        (x) => x.state.reception.kind === "elder" && upcoming(x.state)[0]?.kind === "elder",
      ),
    );
    s.place(3);
    s.place(4);
    return s;
  }
  const colorsOf = (calls: Call[]): string[] =>
    calls.flatMap((c) => (c.t === "polygon" ? [c.color] : []));

  it("強調を渡さないときは、元の絵のまま(縁の色が出ない)", () => {
    const r = recorder();
    renderScene(r.painter, buildView(turned(), 1));
    expect(colorsOf(r.calls)).not.toContain(EMPHASIS_COLOR);
  });

  it("look を省いたときの描画呼び出し列は、fx を渡さないときと完全に一致し、元の吹き出しを使う", () => {
    const omitted = recorder();
    renderScene(omitted.painter, buildView(turned(), 1), 0);
    const explicit = recorder();
    renderScene(explicit.painter, buildView(turned(), 1), 0, {});
    expect(explicit.calls).toEqual(omitted.calls);
    expect(omitted.calls.some((c) => c.t === "sprite" && c.sprite === sprites.bubble)).toBe(true);
    expect(omitted.calls.some((c) => c.t === "sprite" && c.sprite === sprites.bubbleBase)).toBe(
      false,
    );
  });

  it("強調があると、縁を吹き出しの土台より先に塗り、点を同じ色で太く描く", () => {
    const r = recorder();
    renderScene(r.painter, buildView(turned(), 1), 0, { look: bubbleLook(0, true) });
    const base = r.calls.findIndex((c) => c.t === "sprite" && c.sprite === sprites.bubbleBase);
    const outline = r.calls.flatMap((c, i) =>
      c.t === "polygon" && c.color === EMPHASIS_COLOR ? [i] : [],
    );
    expect(base).toBeGreaterThan(-1);
    // 縁5つ + 点3つ
    expect(outline).toHaveLength(8);
    expect(outline.slice(0, 5).every((i) => i < base)).toBe(true);
    expect(outline.slice(5).every((i) => i > base)).toBe(true);
    const dots = outline.slice(5).map((i) => r.calls[i]);
    for (const d of dots) {
      if (d?.t !== "polygon") throw new Error();
      expect((d.points[1]?.x ?? 0) - (d.points[0]?.x ?? 0)).toBe(3);
    }
    expect(r.calls.some((c) => c.t === "sprite" && c.sprite === sprites.bubble)).toBe(false);
  });

  it("縁の広がりは、太さのぶん吹き出しの外へ出る(脈動で1ドット広がる)", () => {
    const left = (outline: number): number => {
      const r = recorder();
      renderScene(r.painter, buildView(turned(), 1), 0, {
        look: { color: EMPHASIS_COLOR, outline, dotSize: 3 },
      });
      const xs = r.calls.flatMap((c) =>
        c.t === "polygon" && c.color === EMPHASIS_COLOR ? c.points.map((p) => p.x) : [],
      );
      return Math.min(...xs);
    };
    expect(left(2)).toBe(left(3) + 1);
  });

  it("点が途中のときも、新しい点だけが大きくなる", () => {
    const r = recorder();
    renderScene(r.painter, buildView(turned(), 1), 0, {
      bubble: { dots: 2, scale: 1.5 },
      look: { color: EMPHASIS_COLOR, outline: 2, dotSize: 3 },
    });
    const dots = r.calls
      .filter((c) => c.t === "polygon" && c.color === EMPHASIS_COLOR)
      .slice(5)
      .map((c) => (c.t === "polygon" ? (c.points[1]?.x ?? 0) - (c.points[0]?.x ?? 0) : 0));
    expect(dots).toEqual([3, 5]);
  });

  it("振り向いた区画がないときは、強調を渡しても何も足さない", () => {
    const a = recorder();
    const b = recorder();
    const s = new Session(5);
    renderScene(a.painter, buildView(s, 1));
    renderScene(b.painter, buildView(s, 1), 0, { look: bubbleLook(0, false) });
    expect(b.calls).toEqual(a.calls);
  });
});
