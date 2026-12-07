import { HUD_H, HUD_W, SCENE_H, SCENE_W, hitSlot, scaleFor } from "../layout";
import { renderHud, renderScene } from "../scene";
import { chooseSeed, randomSeed } from "../seed";
import { Session } from "../session";
import { texts } from "../texts";
import { advance, createTimer, remainingRatio } from "../timer";
import { buildView } from "../view";
import { canvasPainter } from "./canvasPainter";

// DOM への配線だけ。判断はすべて、DOM に触れない純粋なモジュールに任せる。
function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`要素がありません: ${id}`);
  return found as T;
}

const hud = el<HTMLCanvasElement>("hud");
const scene = el<HTMLCanvasElement>("scene");
const waitButton = el<HTMLButtonElement>("wait");
const againButton = el<HTMLButtonElement>("again");
const result = el("result");

let session = new Session(chooseSeed(location.search, import.meta.env.DEV));
let timer = createTimer(0);
let scale = scaleFor(innerWidth, innerHeight);
let dirty = true;
let last: number | null = null;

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

function restart(): void {
  session = new Session(randomSeed());
  timer = createTimer(0);
  dirty = true;
}

function frame(now: number): void {
  const delta = last === null ? 0 : now - last;
  last = now;
  const state = session.state;
  const tick = advance(timer, state.turn, state.ended !== null, delta);
  timer = tick.timer;
  if (tick.timeout && session.timeout()) dirty = true;

  const view = buildView(session, remainingRatio(timer));
  renderHud(canvasPainter(hud.getContext("2d") as CanvasRenderingContext2D, scale), view);
  if (dirty) {
    renderScene(canvasPainter(scene.getContext("2d") as CanvasRenderingContext2D, scale), view);
    waitButton.textContent = view.waitLabel;
    waitButton.disabled = !view.waitPressable;
    result.hidden = view.ended === null;
    el("heading").textContent = view.ended?.heading ?? "";
    el("served").textContent = view.ended?.served ?? "";
    dirty = false;
  }
  requestAnimationFrame(frame);
}

scene.addEventListener("click", (e) => {
  const box = scene.getBoundingClientRect();
  const slot = hitSlot((e.clientX - box.left) / scale, (e.clientY - box.top) / scale);
  if (slot !== null && session.place(slot)) dirty = true;
});
waitButton.addEventListener("click", () => {
  if (session.wait()) dirty = true;
});
againButton.addEventListener("click", restart);
againButton.textContent = texts.again;
document.title = texts.title;
addEventListener("resize", resize);
resize();
requestAnimationFrame(frame);
