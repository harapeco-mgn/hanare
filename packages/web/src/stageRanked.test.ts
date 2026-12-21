import { describe, expect, it } from "vitest";
import { STAGES, createInitialState, step, type Op, type State } from "@hanare/rules";
import { createApiClient, type FetchLike } from "./api";
import { stageMode } from "./course";
import { LAYOUTS, boxOf, centerX } from "./layout";
import type { Painter, Point } from "./painter";
import { Game } from "./progress";
import { RankedSource } from "./ranked";
import { renderField, renderScene } from "./scene";
import { Session } from "./session";
import { sprites } from "./sprites";
import { buildView } from "./view";

/** 通信は全部記録する。ステージ付きの遊びは、どの経路でも送られない。 */
function setup(): { source: RankedSource; urls: string[] } {
  const urls: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    urls.push(url);
    if (url === "/api/sessions") {
      return new Response(JSON.stringify({ session_id: "s1", seed: 1001 }), { status: 201 });
    }
    return new Response(JSON.stringify({ score: 0, turns: 0 }), { status: 200 });
  };
  const source = new RankedSource(
    createApiClient(fetchFn),
    () => "u1",
    () => 1000,
    () => 777,
  );
  return { source, urls };
}

/** ステージ付きで、終わった状態を作る。 */
function stageEnded(): { state: State; record: Op[] } {
  const record: Op[] = [];
  let state = createInitialState(1, "line5");
  for (let i = 0; i < 20 && state.ended === null; i++) {
    const r = step(state, "w");
    if (!r.valid) break;
    state = r.state;
    record.push("w");
  }
  if (state.ended === null) throw new Error("終わらない");
  return { state, record };
}

describe("ステージ付きの記録は送らない", () => {
  it("ログイン中・種が取れていても、ステージの遊びの終わりでは、記録を送らない", async () => {
    const { source, urls } = setup();
    await source.prefetch();
    source.take(); // スコアアタックとして始めた遊びが、記録を送れる状態にある
    expect(source.sendable).toBe(true);
    const { state, record } = stageEnded();
    expect(state.stage).toBe("line5");
    expect(await source.finish(state, record)).toEqual({ kind: "skipped" });
    expect(urls.filter((u) => u.endsWith("/result"))).toEqual([]);
  });

  it("対照: ステージなしの終わりは、従来どおり送る", async () => {
    const { source, urls } = setup();
    await source.prefetch();
    source.take();
    let state = createInitialState(1);
    const record: Op[] = [];
    for (let i = 0; i < 20 && state.ended === null; i++) {
      const r = step(state, "w");
      if (!r.valid) break;
      state = r.state;
      record.push("w");
    }
    expect(await source.finish(state, record)).toEqual({ kind: "sent" });
    expect(urls.some((u) => u.endsWith("/result"))).toBe(true);
  });

  it("送る本文に、ステージは載らない(送信の経路に stage がない)", async () => {
    const bodies: string[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      if (init.body !== undefined) bodies.push(String(init.body));
      return url === "/api/sessions"
        ? new Response(JSON.stringify({ session_id: "s1", seed: 5 }), { status: 201 })
        : new Response("{}", { status: 200 });
    };
    const source = new RankedSource(
      createApiClient(fetchFn),
      () => "u1",
      () => 1,
      () => 2,
    );
    await source.prefetch();
    source.take();
    let state = createInitialState(5);
    for (let i = 0; i < 20 && state.ended === null; i++) {
      const r = step(state, "w");
      if (r.valid) state = r.state;
    }
    await source.finish(state, ["w", "w", "w", "w"]);
    expect(bodies.length).toBeGreaterThan(0);
    for (const b of bodies) expect(b).not.toMatch(/stage/);
  });

  it("ステージを遊ぶ間、ゲームは終了の通知に stage 付きの状態を渡す(画面側がここで送らない判断をする)", () => {
    const ended: (string | undefined)[] = [];
    const g = new Game(
      () => 1,
      (state) => ended.push(state.stage),
    );
    g.start(stageMode("line5"));
    for (let i = 0; i < 1000 && g.stage === "playing"; i++) g.tick(100);
    expect(ended).toEqual(["line5"]);
  });
});

function recorder() {
  const polygons: { points: readonly Point[]; color: string }[] = [];
  const sprs: { sprite: unknown; x: number; y: number }[] = [];
  const painter: Painter = {
    polygon: (points, color) => polygons.push({ points, color }),
    sprite: (sprite, x, y) => sprs.push({ sprite, x, y }),
    text: () => {},
  };
  return { painter, polygons, sprs };
}

describe("ステージの描画", () => {
  it("背景は配置の大きさで描き、円形は通り道を道の色で塗る", () => {
    for (const id of ["line8", "line5", "ring6"] as const) {
      const layout = LAYOUTS[id];
      const r = recorder();
      renderField(r.painter, buildView(new Session(1, id), 1).slots, [], {}, layout);
      const bg = r.polygons[0]?.points ?? [];
      expect(bg[2]).toEqual({ x: layout.sceneW, y: layout.sceneH });
      const roadColored = r.polygons.filter((p) => p.color === "#dccb9f").length;
      expect(roadColored).toBe(1 + layout.paths.length);
    }
  });

  it("温室の絵は、ステージの最後の番号の区画にだけ描く", () => {
    for (const id of ["line8", "line5", "ring6"] as const) {
      const layout = LAYOUTS[id];
      const r = recorder();
      renderScene(r.painter, buildView(new Session(1, id), 1), 0, { layout });
      const houses = r.sprs.filter((s) => s.sprite === sprites.greenhouse);
      expect(houses).toHaveLength(1);
      const box = boxOf(STAGES[id].greenhouse, layout);
      expect([houses[0]?.x, houses[0]?.y]).toEqual([box.x, box.y]);
    }
  });

  it("暗転は配置の全体を覆う", () => {
    const layout = LAYOUTS.ring6;
    const r = recorder();
    renderScene(r.painter, buildView(new Session(1, "ring6"), 1), 0.5, { layout });
    const last = r.polygons[r.polygons.length - 1];
    expect(last?.points[2]).toEqual({ x: layout.sceneW, y: layout.sceneH });
  });

  it("人は、ステージの区画の位置に立つ", () => {
    const layout = LAYOUTS.ring6;
    const s = new Session(1, "ring6");
    s.place(5);
    const r = recorder();
    renderScene(r.painter, buildView(s, 1), 0, { layout });
    const person = r.sprs.find((p) => Object.values(sprites.side).includes(p.sprite as never));
    expect(person?.x).toBe(boxOf(5, layout).x);
    expect(person?.y).toBe(boxOf(5, layout).y + 8);
    expect(centerX(5, layout)).toBe(24);
  });
});
