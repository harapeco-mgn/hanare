import { RULE_VERSION } from "@hanare/rules";
import { BestKeeper, type BestResult } from "../best";
import { HUD_H, HUD_W, SCENE_H, SCENE_W, hitSlot, scaleFor } from "../layout";
import { Game } from "../progress";
import { resultText } from "../result";
import { renderField, renderHud, renderScene } from "../scene";
import { chooseSeed, randomSeed } from "../seed";
import { texts } from "../texts";
import { buildView, emptySlots } from "../view";
import { canvasPainter } from "./canvasPainter";
import { browserStorage } from "./storage";

// DOM への配線だけ。判断はすべて、DOM に触れない純粋なモジュールに任せる。
function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`要素がありません: ${id}`);
  return found as T;
}

/** 文字は textContent だけで入れる(HTML として差し込まない)。 */
function setText(id: string, value: string | null): void {
  const node = el(id);
  node.textContent = value ?? "";
  node.hidden = value === null;
}

const app = el("app");
const hud = el<HTMLCanvasElement>("hud");
const scene = el<HTMLCanvasElement>("scene");
const waitButton = el<HTMLButtonElement>("wait");
const againButton = el<HTMLButtonElement>("again");
const startButton = el<HTMLButtonElement>("start");
const result = el("result");
const title = el("title");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

const best = new BestKeeper(browserStorage(), RULE_VERSION);
let lastBest: BestResult = { best: null, improved: false };
// 最初の種だけ ?seed= が効く(開発サーバーのとき)。以後は乱数。
let firstSeed: number | null = chooseSeed(location.search, import.meta.env.DEV);
const game = new Game(
  () => {
    const seed = firstSeed ?? randomSeed();
    firstSeed = null;
    return seed;
  },
  (state) => {
    lastBest = best.submit(state.served);
  },
);

let scale = scaleFor(innerWidth, innerHeight);
let dirty = true;
let last: number | null = null;
let shownStage: string | null = null;
let shownDarkness = -1;
let resultShown = false;

function resize(): void {
  scale = scaleFor(innerWidth, innerHeight);
  for (const [canvas, w, h] of [
    [hud, HUD_W, HUD_H],
    [scene, SCENE_W, SCENE_H],
  ] as const) {
    canvas.width = w * scale;
    canvas.height = h * scale;
    canvas.style.width = `${w * scale}px`;
    canvas.style.height = `${h * scale}px`;
  }
  dirty = true;
}

function showTitle(): void {
  setText("title-best", lastBestText());
}

function lastBestText(): string | null {
  const value = best.best;
  return value === null ? null : texts.best(value);
}

function showResult(): void {
  const session = game.session;
  const reason = game.reason;
  if (session === null || reason === null) return;
  const text = resultText(reason, session.state.served, lastBest);
  setText("heading", text.heading);
  setText("body", text.body);
  setText("served", text.served);
  setText("best", text.best);
  setText("best-updated", text.bestUpdated);
}

function frame(now: number): void {
  const delta = last === null ? 0 : now - last;
  last = now;
  game.tick(delta);
  const motion = reduced.matches;
  const stage = game.stage;
  const dark = game.darkness(motion);

  if (stage !== shownStage || dark !== shownDarkness) dirty = true;
  const session = game.session;
  if (stage === "title" || session === null) {
    if (dirty) {
      const painter = canvasPainter(scene.getContext("2d") as CanvasRenderingContext2D, scale);
      renderField(painter, emptySlots());
    }
  } else {
    const view = buildView(session, game.timeFraction);
    renderHud(canvasPainter(hud.getContext("2d") as CanvasRenderingContext2D, scale), view, dark);
    if (dirty) {
      renderScene(
        canvasPainter(scene.getContext("2d") as CanvasRenderingContext2D, scale),
        view,
        dark,
      );
      waitButton.textContent = view.waitLabel;
      waitButton.disabled = !view.waitPressable;
    }
  }

  if (dirty) {
    if (stage !== shownStage) {
      app.dataset.stage = stage;
      title.hidden = stage !== "title";
      if (stage === "title") showTitle();
      if (stage !== "ended") {
        result.hidden = true;
        resultShown = false;
      }
    }
    shownStage = stage;
    shownDarkness = dark;
    dirty = false;
  }

  if (stage === "ended") {
    const timing = game.timing(motion);
    if (timing.visible && !resultShown) {
      showResult();
      result.hidden = false;
      resultShown = true;
      againButton.focus();
    }
    againButton.setAttribute("aria-disabled", String(!timing.againEnabled));
  }
  requestAnimationFrame(frame);
}

scene.addEventListener("click", (e) => {
  const box = scene.getBoundingClientRect();
  const slot = hitSlot((e.clientX - box.left) / scale, (e.clientY - box.top) / scale);
  if (slot !== null && game.place(slot)) dirty = true;
});
waitButton.addEventListener("click", () => {
  if (game.wait()) dirty = true;
});
startButton.addEventListener("click", () => {
  if (game.start()) dirty = true;
});
againButton.addEventListener("click", () => {
  if (game.again(reduced.matches)) dirty = true;
});
againButton.textContent = texts.again;
startButton.textContent = texts.start;
el("title-name-text").textContent = texts.title;
el("title-ruby").textContent = texts.titleRuby;
el("title-sub").textContent = texts.titleSub;
document.title = texts.title;
addEventListener("resize", resize);
resize();
requestAnimationFrame(frame);
