import { describe, expect, it } from "vitest";
import { STAGES, createInitialState, play, step, verifyRecord, type StageId } from "@hanare/rules";
import { ATTACK, stageMode, type Mode } from "./course";
import { LAYOUTS, DEFAULT_LAYOUT } from "./layout";
import { Game } from "./progress";
import { Session } from "./session";
import { buildFrame } from "./frame";
import { buildView, emptySlots } from "./view";

/** 規定人数までを、安全な区画を選んで案内する(ルールの step で試す。画面側の判定ではない)。 */
function playToClear(game: Game, stage: StageId): void {
  const session = game.session;
  if (session === null) throw new Error("始まっていない");
  for (let i = 0; i < 400 && game.stage === "playing"; i++) {
    let moved = false;
    for (let p = 0; p < STAGES[stage].placeCount && !moved; p++) {
      if (session.state.occupancy[p] !== null) continue;
      const r = step(session.state, p);
      if (r.valid && (r.state.ended === null || r.state.ended.reason === "cleared")) {
        moved = game.place(p);
      }
    }
    if (!moved && !game.wait()) break;
  }
}

/** 規定人数に達して終わる種(先頭から探す)。 */
function clearingSeed(stage: StageId): number {
  for (let seed = 0; seed < 200; seed++) {
    const g = new Game(() => seed);
    g.start(stageMode(stage));
    playToClear(g, stage);
    if (g.reason === "cleared") return seed;
  }
  throw new Error("見つからない");
}

function clearedGame(
  stage: StageId,
  onEnd?: Game extends never ? never : ConstructorParameters<typeof Game>[1],
) {
  const seed = clearingSeed(stage);
  const seen: Mode[] = [];
  const g = new Game((m) => {
    seen.push(m);
    return seed;
  }, onEnd);
  g.start(stageMode(stage));
  playToClear(g, stage);
  return { g, seen, seed };
}

/** 時間切れで終わるまで進める(終わったらすぐ止める)。 */
function runOut(g: Game): void {
  for (let i = 0; i < 1000 && g.stage === "playing"; i++) g.tick(100);
}

describe("セッション(ステージ)", () => {
  it("ステージの区画数だけ案内でき、温室は区画数と同じ番号。範囲外は何も変えない", () => {
    for (const id of ["line8", "line5", "ring6"] as const) {
      const def = STAGES[id];
      const s = new Session(3, id);
      expect(s.state.occupancy).toHaveLength(def.placeCount);
      expect(s.place(def.placeCount)).toBe(false);
      expect(s.place(def.greenhouse)).toBe(true);
      expect(s.record).toEqual([def.greenhouse]);
    }
    expect(new Session(3, "line5").place(5)).toBe(true);
    expect(new Session(3).place(8)).toBe(true);
    expect(new Session(3).place(9)).toBe(false);
  });

  it("案内してからの経過ターン(ステージの区画数ぶん)", () => {
    const s = new Session(3, "line5");
    s.place(4);
    expect(s.elapsedAt(4)).toBe(0);
    expect(s.elapsedAt(5)).toBeNull();
    expect(s.stage).toBe("line5");
  });
});

describe("進行(ステージ)", () => {
  it("ステージを選んで始めると、そのステージの状態・配置で遊ぶ。種の決定にも遊び方が渡る", () => {
    const seen: Mode[] = [];
    const g = new Game((m) => (seen.push(m), 5));
    expect(g.start(stageMode("ring6"))).toBe(true);
    expect(seen).toEqual([stageMode("ring6")]);
    expect(g.session?.state.stage).toBe("ring6");
    expect(g.session?.state.occupancy).toHaveLength(7);
    expect(g.layout).toBe(LAYOUTS.ring6);
    expect(g.mode).toEqual(stageMode("ring6"));
    expect(g.start(stageMode("line5"))).toBe(false);
  });

  it("はじめる(従来)はスコアアタック: 状態にステージを持たず、従来の配置", () => {
    const g = new Game(() => 1);
    g.start();
    expect(g.mode).toEqual(ATTACK);
    expect(g.session?.state.stage).toBeUndefined();
    expect(g.session?.state.occupancy).toHaveLength(9);
    expect(g.layout).toBe(DEFAULT_LAYOUT);
  });

  it("規定人数に達すると cleared で終わり、点数・ランキングの経路に載るのは記録だけ", () => {
    const ends: { stage: StageId | undefined; reason: string | undefined }[] = [];
    const { g, seed } = clearedGame("line5", (state) =>
      ends.push({ stage: state.stage, reason: state.ended?.reason }),
    );
    expect(g.stage).toBe("ended");
    expect(g.reason).toBe("cleared");
    expect(ends).toEqual([{ stage: "line5", reason: "cleared" }]);
    expect(g.session?.state.served).toBeGreaterThanOrEqual(STAGES.line5.clearAt as number);
    // 記録を、ステージ付きで再生すると同じ終わりになる(ステージなしでは別の遊び)
    const record = g.session?.record ?? [];
    expect(verifyRecord(seed, record, "line5").ok).toBe(true);
    const states = play(seed, record, "line5");
    expect(states[states.length - 1]?.ended).toEqual({ reason: "cleared" });
  });

  it("クリア: 暗くならず、結果が短い間のあとに出る。次のステージへ進める", () => {
    const { g } = clearedGame("line8");
    expect(g.darkness(false)).toBe(0);
    expect(g.timing(false).visible).toBe(false);
    expect(g.next).toEqual(stageMode("line5"));
    expect(g.advance(false)).toBe(false); // まだ押せない
    g.tick(100);
    for (let i = 0; i < 30; i++) g.tick(100);
    expect(g.timing(false)).toEqual({ visible: true, againEnabled: true });
    expect(g.darkness(false)).toBe(0);
    expect(g.advance(false)).toBe(true);
    expect(g.stage).toBe("playing");
    expect(g.mode).toEqual(stageMode("line5"));
    expect(g.layout).toBe(LAYOUTS.line5);
    expect(g.session?.state.stage).toBe("line5");
    expect(g.session?.state.turn).toBe(0);
  });

  it("最後のステージをクリアしても、次はない(進めない)", () => {
    const { g } = clearedGame("ring6");
    for (let i = 0; i < 30; i++) g.tick(100);
    expect(g.next).toBeNull();
    expect(g.advance(false)).toBe(false);
    expect(g.stage).toBe("ended");
  });

  it("クリア以外で終わったステージ(待ちくたびれ)では、次へ進めず、もう一度だけ", () => {
    const g = new Game(() => 1);
    g.start(stageMode("line8"));
    for (let i = 0; i < 400; i++) g.tick(100);
    expect(g.reason).toBe("timeout");
    for (let i = 0; i < 60; i++) g.tick(100);
    expect(g.next).toBeNull();
    expect(g.advance(false)).toBe(false);
    expect(g.again(false)).toBe(true);
    expect(g.mode).toEqual(stageMode("line8"));
  });

  it("もう一度は、同じステージを新しい種で始める", () => {
    const { g, seen } = clearedGame("line5");
    for (let i = 0; i < 30; i++) g.tick(100);
    expect(g.again(false)).toBe(true);
    expect(seen).toEqual([stageMode("line5"), stageMode("line5")]);
    expect(g.mode).toEqual(stageMode("line5"));
  });

  it("ステージの途中でスコアアタックへ戻れる(いまの遊びは捨て、終了の通知は出ない)", () => {
    let ended = 0;
    const g = new Game(
      () => 1,
      () => void (ended += 1),
    );
    g.start(stageMode("ring6"));
    g.place(0);
    expect(g.switchTo(ATTACK, false)).toBe(true);
    expect(g.stage).toBe("playing");
    expect(g.mode).toEqual(ATTACK);
    expect(g.session?.state.stage).toBeUndefined();
    expect(g.session?.state.turn).toBe(0);
    expect(g.layout).toBe(DEFAULT_LAYOUT);
    expect(ended).toBe(0);
  });

  it("切り替えは、タイトルでは使えず、終わった直後の少しの間も使えない", () => {
    const g = new Game(() => 1);
    expect(g.switchTo(ATTACK, false)).toBe(false);
    g.start(stageMode("line5"));
    runOut(g);
    expect(g.stage).toBe("ended");
    expect(g.switchTo(ATTACK, false)).toBe(false);
    for (let i = 0; i < 60; i++) g.tick(100);
    expect(g.switchTo(stageMode("ring6"), false)).toBe(true);
    expect(g.mode).toEqual(stageMode("ring6"));
  });

  it("結果が出て少し経つと、タイトルへ戻れる(ステージを選び直せる)", () => {
    const g = new Game(() => 1);
    expect(g.toTitle(false)).toBe(false);
    g.start();
    runOut(g);
    expect(g.toTitle(false)).toBe(false);
    for (let i = 0; i < 60; i++) g.tick(100);
    expect(g.toTitle(false)).toBe(true);
    expect(g.stage).toBe("title");
    expect(g.session).toBeNull();
    expect(g.reason).toBeNull();
    expect(g.start(stageMode("ring6"))).toBe(true);
    expect(g.layout).toBe(LAYOUTS.ring6);
  });

  it("円形では、区画 5(端)と 0 の案内も、画面の人の数は占有と一致する", () => {
    const g = new Game(() => 2);
    g.start(stageMode("ring6"));
    g.place(5);
    g.place(3);
    g.tick(5000);
    expect(g.figures().filter((f) => f.live)).toHaveLength(
      g.session?.state.occupancy.filter((o) => o !== null).length ?? -1,
    );
  });

  it("歩きは遊びに関わらない: 時計を進めても、ステージの状態は案内と待たせるだけで変わる", () => {
    const a = new Game(() => 9);
    const b = new Game(() => 9);
    a.start(stageMode("ring6"));
    b.start(stageMode("ring6"));
    a.place(1);
    b.place(1);
    a.tick(40);
    b.tick(900);
    expect(a.session?.state).toEqual(b.session?.state);
    expect(a.session?.state).toEqual(
      step(createInitialState(9, "ring6"), 1).valid
        ? (step(createInitialState(9, "ring6"), 1) as { state: unknown }).state
        : null,
    );
  });
});

describe("画面のデータ(ステージ)", () => {
  it("見せる区画の数はステージの占有の数で、フレームには配置が載る", () => {
    for (const id of ["line8", "line5", "ring6"] as const) {
      const g = new Game(() => 1);
      g.start(stageMode(id));
      const frame = buildFrame(g, null, 0, false);
      expect(frame?.view.slots).toHaveLength(STAGES[id].placeCount);
      expect(frame?.fx.layout).toBe(LAYOUTS[id]);
    }
    expect(buildView(new Session(1, "line5"), 1).slots).toHaveLength(6);
    expect(emptySlots(7)).toHaveLength(7);
    expect(emptySlots()).toHaveLength(9);
  });
});
