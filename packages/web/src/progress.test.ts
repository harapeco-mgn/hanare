import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { verifyRecord } from "@hanare/rules";
import { Game } from "./progress";
import { buildView } from "./view";
import { Session } from "./session";

function seeds(...list: number[]): () => number {
  let i = 0;
  return () => list[i++ % list.length] as number;
}

/** 区画0、1の順に案内して隣り合いで終わる種を探す。 */
function turnedSeed(): number {
  for (let seed = 0; seed < 5000; seed++) {
    const s = new Session(seed);
    s.place(0);
    s.place(1);
    if (s.state.ended?.reason === "turned") return seed;
  }
  throw new Error("見つからない");
}

function ended(g: Game, how: "wait" | "timeout" | "turned"): void {
  g.start();
  if (how === "wait") for (let i = 0; i < 4; i++) g.wait();
  else if (how === "timeout") for (let i = 0; i < 200; i++) g.tick(100);
  else {
    g.place(0);
    g.place(1);
  }
}

describe("進行", () => {
  it("読み込み直後はタイトルで、時間も案内も動かない", () => {
    const g = new Game(seeds(1));
    expect(g.stage).toBe("title");
    expect(g.session).toBeNull();
    g.tick(100);
    expect(g.place(0)).toBe(false);
    expect(g.wait()).toBe(false);
    expect(g.again(false)).toBe(false);
    expect(g.stage).toBe("title");
  });

  it("はじめるで新しい種の遊びが始まり、2回目は何も変えない", () => {
    const g = new Game(seeds(11, 22));
    expect(g.start()).toBe(true);
    expect(g.stage).toBe("playing");
    expect(g.session?.seed).toBe(11);
    expect(g.start()).toBe(false);
    expect(g.session?.seed).toBe(11);
  });

  it("使い切りで終わり、終わりへの移行は1回だけ", () => {
    const calls: number[] = [];
    const g = new Game(seeds(5), (s) => calls.push(s.served));
    ended(g, "wait");
    expect(g.stage).toBe("ended");
    expect(g.reason).toBe("exhausted");
    g.tick(100);
    g.wait();
    g.place(3);
    expect(calls).toHaveLength(1);
  });

  it("時間切れで終わる", () => {
    const g = new Game(seeds(5));
    ended(g, "timeout");
    expect(g.stage).toBe("ended");
    expect(g.reason).toBe("timeout");
  });

  it("隣り合いで終わる", () => {
    const g = new Game(seeds(turnedSeed()));
    ended(g, "turned");
    expect(g.reason).toBe("turned");
  });

  it("終わった間は案内も待たせるも通らず、記録が増えない", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -2, max: 12 }), { maxLength: 30 }), (slots) => {
        const g = new Game(seeds(5));
        ended(g, "wait");
        const before = g.session?.record.length;
        for (const s of slots) {
          g.place(s);
          g.wait();
          g.tick(50);
        }
        expect(g.session?.record.length).toBe(before);
        expect(g.session?.state.ended).not.toBeNull();
      }),
    );
  });

  it("終わらせた操作で点数が変わらない(画面の人数は再生の点数と一致)", () => {
    for (const how of ["wait", "timeout", "turned"] as const) {
      const seed = how === "turned" ? turnedSeed() : 5;
      const g = new Game(seeds(seed));
      ended(g, how);
      const s = g.session as Session;
      const r = verifyRecord(seed, s.record);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.score).toBe(s.state.served);
    }
  });

  it("ランダムな合図列でも、段階は title → playing → ended → playing だけ", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("start", "again", "wait", "tick", "place0", "place1"), {
          maxLength: 60,
        }),
        (signals) => {
          const g = new Game(seeds(5, 6, 7));
          let prev = g.stage;
          let visitedTitle = false;
          for (const sg of signals) {
            if (sg === "start") g.start();
            else if (sg === "again") g.again(false);
            else if (sg === "wait") g.wait();
            else if (sg === "tick") g.tick(100);
            else g.place(sg === "place0" ? 0 : 1);
            const now = g.stage;
            if (now === "title") visitedTitle = true;
            if (now !== prev) {
              const ok =
                (prev === "title" && now === "playing") ||
                (prev === "playing" && now === "ended") ||
                (prev === "ended" && now === "playing");
              expect(ok).toBe(true);
              if (now === "title") expect(visitedTitle).toBe(true);
            }
            prev = now;
          }
        },
      ),
    );
  });
});

describe("もう一度", () => {
  it("出現から500ms経つまで押せない。押すとタイトルを経ず新しい種で作り直す", () => {
    const g = new Game(seeds(5, 77));
    ended(g, "wait");
    expect(g.again(false)).toBe(false);
    for (let i = 0; i < 18; i++) g.tick(100);
    expect(g.timing(false)).toEqual({ visible: true, againEnabled: false });
    g.tick(100);
    expect(g.timing(false).againEnabled).toBe(true);
    expect(g.again(false)).toBe(true);
    expect(g.stage).toBe("playing");
    expect(g.session?.seed).toBe(77);
    expect(g.session?.record).toEqual([]);
    expect(g.session?.state.turn).toBe(0);
    expect(g.darkness(false)).toBe(0);
    expect(g.endedMs).toBe(0);
    expect(g.timeFraction).toBe(1);
  });

  it("2回遊んで、2回目の記録は新しい種で再生できる", () => {
    const g = new Game(seeds(5, 77));
    ended(g, "wait");
    for (let i = 0; i < 30; i++) g.tick(100);
    g.again(false);
    g.place(0);
    for (let i = 0; i < 4; i++) g.wait();
    const s = g.session as Session;
    expect(s.record).toEqual([0, "w", "w", "w"]);
    expect(verifyRecord(77, s.record).ok).toBe(true);
  });

  it("遊んでいる途中の「もう一度」は何も変えない", () => {
    const g = new Game(seeds(5, 77));
    g.start();
    g.place(0);
    expect(g.again(true)).toBe(false);
    expect(g.session?.seed).toBe(5);
    expect(g.session?.record).toEqual([0]);
  });

  it("経過は1回100msまで。終わった間だけ暗転が進む", () => {
    const g = new Game(seeds(5));
    ended(g, "wait");
    g.tick(100000);
    expect(g.endedMs).toBe(100);
    g.tick(Number.NaN);
    g.tick(-30);
    expect(g.endedMs).toBe(100);
    expect(g.darkness(false)).toBeGreaterThan(0);
    expect(g.darkness(true)).toBe(0.6);
  });

  it("終了前は暗転も結果もない", () => {
    const g = new Game(seeds(5));
    expect(g.darkness(false)).toBe(0);
    expect(g.timing(false)).toEqual({ visible: false, againEnabled: false });
    expect(g.reason).toBeNull();
    g.start();
    expect(g.darkness(false)).toBe(0);
    expect(g.reason).toBeNull();
  });
});

/** 25ms ずつ進める(1回の更新の上限より細かく)。 */
function run(g: Game, ms: number): void {
  for (let t = 0; t < ms; t += 25) g.tick(25);
}

describe("歩きと動きの時計", () => {
  it("案内すると道を歩き、時間とともに進む。向かっている区画は使用中", () => {
    const g = new Game(seeds(5));
    g.start();
    expect(g.figures()).toEqual([]);
    expect(g.place(3)).toBe(true);
    const f0 = g.figures()[0];
    expect(f0).toMatchObject({ slot: 3, x: 0, y: 79, layer: "road", live: true });
    expect(g.place(3)).toBe(false);
    run(g, 300);
    const f1 = g.figures()[0];
    expect(f1?.x).toBeCloseTo(36, 6);
    expect(g.motionMs).toBe(300);
  });

  it("歩いている途中でも別の区画を案内できる。ターン・点数・記録は従来どおり", () => {
    const g = new Game(seeds(5));
    g.start();
    g.place(0);
    run(g, 100);
    expect(g.place(6)).toBe(true);
    expect(g.session?.record).toEqual([0, 6]);
    expect(g.session?.state.turn).toBe(2);
    expect(g.figures()).toHaveLength(2);
  });

  it("着いたら区画の中に立ち、動きを減らす設定なら案内の瞬間に着く", () => {
    const g = new Game(seeds(5));
    g.start();
    g.place(2, true);
    expect(g.figures()[0]).toMatchObject({ x: 72, y: 56, layer: "slot", look: "side" });
  });

  it("性質: ランダムな操作でも、人の数は占有と一致し、時計は戻らず、終わったあと記録は増えない", () => {
    const op = fc.oneof(
      fc.record({ k: fc.constant("place" as const), slot: fc.integer({ min: -1, max: 9 }) }),
      fc.record({ k: fc.constant("wait" as const) }),
      fc.record({ k: fc.constant("tick" as const), ms: fc.integer({ min: 0, max: 400 }) }),
    );
    fc.assert(
      fc.property(fc.array(op, { maxLength: 60 }), fc.boolean(), (ops, reduced) => {
        const g = new Game(seeds(5, 9, 21));
        g.start();
        let motion = 0;
        for (const o of ops) {
          const before = g.session?.record.length ?? 0;
          const wasEnded = g.stage === "ended";
          if (o.k === "place") g.place(o.slot, reduced);
          else if (o.k === "wait") g.wait();
          else g.tick(o.ms);
          expect(g.motionMs).toBeGreaterThanOrEqual(motion);
          motion = g.motionMs;
          if (wasEnded) expect(g.session?.record.length).toBe(before);
          const occupied = g.session?.state.occupancy.filter((x) => x !== null).length ?? 0;
          expect(g.figures().filter((f) => f.live)).toHaveLength(occupied);
        }
      }),
    );
  });
});

describe("隣り合いで終わるときの順番", () => {
  function turnedGame(reduced: boolean): Game {
    const g = new Game(seeds(turnedSeed()));
    g.start();
    g.place(0, reduced);
    g.place(1, reduced);
    return g;
  }

  it("案内の瞬間に入力は止まるが、着くまで振り向かず、吹き出しも出ない", () => {
    const g = turnedGame(false);
    expect(g.stage).toBe("ended");
    expect(g.place(5)).toBe(false);
    expect(g.reveal).toEqual({ slot: 0, pose: "side", sinceTurnMs: null });
    expect(g.darkness(false)).toBe(0);
    run(g, 500); // 区画1に着くのは 525ms
    expect(g.reveal.pose).toBe("side");
    expect(g.motionMs).toBe(500);
  });

  it("着いた瞬間から150msは画面の動きが止まり、そのあと肩をすくめ、100ms後に振り向く", () => {
    const g = turnedGame(false);
    run(g, 525);
    const frozen = g.motionMs;
    expect(frozen).toBe(525);
    run(g, 100);
    expect(g.reveal.pose).toBe("side");
    expect(g.motionMs).toBe(frozen);
    run(g, 50); // 着いてから150ms
    expect(g.reveal).toMatchObject({ slot: 0, pose: "shrug", sinceTurnMs: null });
    expect(g.figures().find((f) => f.slot === 0)?.look).toBe("shrug");
    run(g, 100); // 着いてから250ms
    expect(g.reveal).toEqual({ slot: 0, pose: "front", sinceTurnMs: 0 });
    expect(g.figures().find((f) => f.slot === 0)?.look).toBe("front");
    expect(g.motionMs).toBe(frozen);
  });

  it("暗転は振り向きの時刻から数える(静止600ms のあと)", () => {
    const g = turnedGame(false);
    run(g, 525 + 250 + 600);
    expect(g.darkness(false)).toBe(0);
    expect(g.timing(false).visible).toBe(false);
    run(g, 25);
    expect(g.darkness(false)).toBeGreaterThan(0);
    run(g, 1200 + 200 - 25);
    expect(g.timing(false).visible).toBe(true);
  });

  it("動きを減らす設定では、歩かず、ヒットストップとぎくっのあと振り向き、沈黙のあと切り替わる", () => {
    const g = turnedGame(true);
    expect(g.reveal.pose).toBe("side");
    run(g, 150);
    expect(g.reveal.pose).toBe("shrug");
    run(g, 100);
    expect(g.reveal.pose).toBe("front");
    run(g, 600);
    expect(g.darkness(true)).toBe(0);
    run(g, 25);
    expect(g.darkness(true)).toBe(0.6);
  });

  it("先にいた人がまだ歩いていて到着が遅いときは、その人が着くまで待つ", () => {
    let seed = -1;
    for (let i = 0; i < 5000 && seed < 0; i++) {
      const s = new Session(i);
      s.place(1);
      s.place(0);
      if (s.state.ended?.reason === "turned") seed = i;
    }
    const g = new Game(seeds(seed));
    g.start();
    g.place(1);
    g.place(0); // 区画0は258msで着くが、先にいた区画1は525msで着く
    expect(g.reveal.slot).toBe(1);
    run(g, 500);
    expect(g.motionMs).toBe(500);
    run(g, 25);
    expect(g.motionMs).toBe(525);
    run(g, 125);
    expect(g.reveal.pose).toBe("side");
    run(g, 25);
    expect(g.reveal.pose).toBe("shrug");
    run(g, 100);
    expect(g.reveal.pose).toBe("front");
  });

  it("小数の刻みでも、十分に進めれば全員が着いて、振り向いた人は正面を向く(区画0〜7)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 7 }),
        fc.double({ min: 1, max: 33, noNaN: true }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 0, max: 30 }),
        (first, stepMs, seedFrom, idle) => {
          let found = -1;
          for (let i = seedFrom; i < seedFrom + 3000 && found < 0; i++) {
            const s = new Session(i);
            s.place(first);
            s.place((first + 1) % 8);
            if (s.state.ended?.reason === "turned") found = i;
          }
          if (found < 0) return true;
          const g = new Game(seeds(found));
          g.start();
          for (let i = 0; i < idle; i++) g.tick(stepMs); // 端数の時刻から歩き出す
          g.place(first);
          g.place((first + 1) % 8);
          for (let i = 0; i < Math.ceil(4000 / stepMs); i++) g.tick(stepMs);
          const figs = g.figures();
          const turned = figs.find((f) => f.slot === g.reveal.slot);
          return (
            turned?.look === "front" && figs.every((f) => f.look !== "walk0" && f.look !== "walk1")
          );
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000);
});

describe("隣り合い以外の終わり", () => {
  it("使い切りで終わると、歩いている人はその位置で止まり、暗転は終了の瞬間から", () => {
    const g = new Game(seeds(5));
    g.start();
    g.place(8);
    run(g, 100);
    for (let i = 0; i < 4; i++) g.wait();
    expect(g.reason).toBe("exhausted");
    const before = g.figures()[0];
    const motion = g.motionMs;
    expect(g.reveal).toEqual({ slot: null, pose: "side", sinceTurnMs: null });
    run(g, 200);
    expect(g.motionMs).toBe(motion);
    expect(g.figures()[0]).toEqual(before);
    expect(g.darkness(false)).toBeGreaterThan(0);
  });

  it("時間切れでも、止まりは入らず、動きの時計は止まる", () => {
    const g = new Game(seeds(5));
    g.start();
    g.place(8);
    for (let i = 0; i < 300 && g.stage === "playing"; i++) g.tick(100);
    expect(g.reason).toBe("timeout");
    const motion = g.motionMs;
    run(g, 100);
    expect(g.motionMs).toBe(motion);
  });
});

const isLeaving = (g: Game): boolean => g.figures().some((f) => f.look.startsWith("leave"));

/** 帰り道の人がいる状態まで、案内と時間を進める(区画 0 から順に、着いてから次を案内)。 */
function untilLeaving(g: Game, reduced = false): void {
  g.start();
  for (const slot of [0, 2, 4, 6, 8]) {
    if (isLeaving(g) || g.stage !== "playing") break;
    g.place(slot, reduced);
    run(g, 700);
  }
}

describe("帰り道と進行", () => {
  it("着く前に帰る人は着いてから、着いたあとに帰る人は帰ってから、帰り道に入る", () => {
    const g = new Game(seeds(5));
    untilLeaving(g);
    expect(isLeaving(g)).toBe(true);
    const f = g.figures().find((x) => x.look.startsWith("leave"));
    expect(f?.live).toBe(false);
  });

  it("帰り道の人が見えていても、押せるかは占有が空きかつ終了前のまま", () => {
    const g = new Game(seeds(5));
    untilLeaving(g);
    const session = g.session as Session;
    const view = buildView(session, g.timeFraction);
    for (const s of view.slots) {
      expect(s.pressable).toBe(session.state.occupancy[s.slot] === null && g.stage === "playing");
    }
    const left = g.figures().find((x) => x.look.startsWith("leave"));
    expect(view.slots[left?.slot ?? -1]?.pressable).toBe(true);
    expect(g.place(left?.slot ?? -1)).toBe(true);
  });

  it("動きを減らす設定では、帰り道の人は現れず、待たせるでも歩かない", () => {
    const g = new Game(seeds(5));
    g.start();
    g.place(0, true);
    g.place(1, true);
    for (let i = 0; i < 3; i++) {
      g.wait(true);
      expect(g.figures().every((f) => f.live || !f.look.startsWith("leave"))).toBe(true);
      expect(g.figures().every((f) => !f.look.startsWith("leave"))).toBe(true);
    }
  });

  it("時間切れで終わったあと、tick を何回進めても人の絵は変わらない", () => {
    const g = new Game(seeds(5));
    untilLeaving(g);
    for (let i = 0; i < 400 && g.stage === "playing"; i++) g.tick(100);
    expect(g.reason).toBe("timeout");
    const before = g.figures();
    for (let i = 0; i < 50; i++) g.tick(37);
    expect(g.figures()).toEqual(before);
  });

  it("使い切りで終わったあとも、人の絵は変わらない", () => {
    const g = new Game(seeds(5));
    untilLeaving(g);
    for (let i = 0; i < 5 && g.stage === "playing"; i++) g.wait();
    expect(g.reason).toBe("exhausted");
    const before = g.figures();
    for (let i = 0; i < 50; i++) g.tick(37);
    expect(g.figures()).toEqual(before);
  });

  it("隣り合いで終わると、2人が着くまで帰り道も進み、そのあとは変わらない", () => {
    const g = new Game(seeds(turnedSeed()));
    g.start();
    g.place(0);
    run(g, 100);
    expect(g.stage).toBe("playing");
    g.place(1);
    expect(g.stage).toBe("ended");
    const before = g.figures().map((f) => f.look);
    run(g, 2000);
    const settled = g.figures();
    run(g, 2000);
    expect(g.figures()).toEqual(settled);
    expect(before.length).toBe(settled.length);
  });

  it("性質: 同じ操作列を reducedMotion の真偽で流しても、状態と記録は完全に一致する", () => {
    const op = fc.oneof(
      fc.record({ k: fc.constant("place" as const), slot: fc.integer({ min: 0, max: 8 }) }),
      fc.record({ k: fc.constant("wait" as const) }),
      fc.record({ k: fc.constant("tick" as const), ms: fc.integer({ min: 0, max: 400 }) }),
    );
    const play = (ops: { k: string; slot?: number; ms?: number }[], reduced: boolean): Game => {
      const g = new Game(seeds(5, 9, 21));
      g.start();
      for (const o of ops) {
        if (o.k === "place") g.place(o.slot ?? 0, reduced);
        else if (o.k === "wait") g.wait(reduced);
        else g.tick(o.ms ?? 0);
      }
      return g;
    };
    fc.assert(
      fc.property(fc.array(op, { maxLength: 60 }), (ops) => {
        const a = play(ops, false);
        const b = play(ops, true);
        expect(a.session?.state).toEqual(b.session?.state);
        expect(a.session?.record).toEqual(b.session?.record);
      }),
      { numRuns: 100 },
    );
  }, 2000);
});
