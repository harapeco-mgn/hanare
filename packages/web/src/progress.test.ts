import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { verifyRecord } from "@hanare/rules";
import { Game } from "./progress";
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
