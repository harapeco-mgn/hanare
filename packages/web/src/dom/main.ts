import { RULE_VERSION } from "@hanare/rules";
import { BestKeeper, type BestResult } from "../best";
import { HUD_H, HUD_W, SCENE_H, SCENE_W, hitSlot, scaleFor } from "../layout";
import { buildFrame, type Press } from "../frame";
import { Game, type Stage } from "../progress";
import { resultText } from "../result";
import { renderField, renderHud, renderScene } from "../scene";
import { chooseSeed, randomSeed } from "../seed";
import { shareClick, siteUrl } from "../share";
import { texts } from "../texts";
import { emptySlots } from "../view";
import { bgmPlan } from "../bgm";
import { MuteKeeper, muteButtonView } from "../mute";
import { Account } from "../account";
import { createApiClient } from "../api";
import { RankedSource, loginExpired, submitNote, type SubmitOutcome } from "../ranked";
import { RankingBoard } from "../ranking";
import { initAccount } from "./account";
import { createBgm } from "./audio";
import { canvasPainter } from "./canvasPainter";
import { wallClockMs } from "./clock";
import { browserFetch } from "./http";
import { initRanking } from "./ranking";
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
const shareButton = el<HTMLButtonElement>("share");
const startButton = el<HTMLButtonElement>("start");
const result = el("result");
const title = el("title");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

// 開くサイトの URL は今の場所から取る。使えない場所(file: など)ではボタンを隠す。
const shareSite = siteUrl(location.href);
shareButton.hidden = shareSite === null;

const storage = browserStorage();
const best = new BestKeeper(storage, RULE_VERSION);
const muteKeeper = new MuteKeeper(storage);
const bgm = createBgm(muteKeeper.muted);
const muteButtons = [el("mute-title"), el("mute-bar"), el("mute-result")];

/** 3 か所の音のボタンを、同じ状態に揃える。 */
function syncMute(): void {
  const muted = muteKeeper.muted;
  const view = muteButtonView(muted, texts);
  for (const button of muteButtons) {
    button.textContent = view.text;
    button.setAttribute("aria-label", view.label);
    button.setAttribute("aria-pressed", view.pressed);
  }
}
syncMute();
let lastBest: BestResult = { best: null, improved: false };
// 最初の種だけ ?seed= が効く(開発サーバーのとき)。以後は乱数。
let firstSeed: number | null = chooseSeed(location.search, import.meta.env.DEV);
const client = createApiClient(browserFetch);
const account = new Account(client);
// 種は遊びを始める瞬間に同期で決まる(サーバーの種が先に取れていればそれ、まだなら画面側の種)。通信は待たない。
const ranked = new RankedSource(
  client,
  () => account.user?.userId ?? null,
  wallClockMs,
  randomSeed,
);
const game = new Game(
  () => {
    const forced = firstSeed;
    firstSeed = null;
    setSubmit(null);
    return ranked.take(forced);
  },
  (state, record) => {
    lastBest = best.submit(state.served);
    // 記録を送るのは裏で。失敗しても結果画面とベストは変わらない。
    const round = game.session;
    if (ranked.sendable) setSubmit("sending");
    void ranked.finish(state, record).then((outcome) => {
      // ログイン切れは、次の遊びが始まっていても反映する(表示だけは次の遊びのものを消さない)。
      if (loginExpired(outcome)) {
        account.expire();
        accountView.refresh();
      }
      if (game.session !== round) return;
      setSubmit(outcome.kind === "skipped" ? null : outcome);
    });
  },
);

function setSubmit(value: SubmitOutcome | "sending" | null): void {
  setText("submit-note", value === null ? null : submitNote(value));
}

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

const sceneCtx = scene.getContext("2d") as CanvasRenderingContext2D;
const hudCtx = hud.getContext("2d") as CanvasRenderingContext2D;
/** 区画を押した直近の記録(沈み・震えの表示用)。 */
let press: Press | null = null;

/** 歩きと演出は毎フレーム描き直す。タイトルの背景だけは、変わったときだけ。 */
function drawTitleField(): void {
  if (dirty) renderField(canvasPainter(sceneCtx, scale), emptySlots());
}

function drawPlaying(game: Game, now: number, dark: number, motion: boolean): void {
  const frame = buildFrame(game, press, now, motion);
  if (frame === null) return;
  renderHud(canvasPainter(hudCtx, scale), frame.view, dark);
  renderScene(canvasPainter(sceneCtx, scale), frame.view, dark, frame.fx);
  if (dirty) {
    waitButton.textContent = frame.view.waitLabel;
    waitButton.disabled = !frame.view.waitPressable;
  }
}

function syncStage(stage: Stage, dark: number): void {
  if (!dirty) return;
  if (stage !== shownStage) {
    app.dataset.stage = stage;
    title.hidden = stage !== "title";
    if (stage === "title") showTitle();
    if (stage === "ended") {
      const plan = bgmPlan({ stage, muted: muteKeeper.muted, hidden: false, reason: game.reason });
      bgm.stopRun(plan.fadeSec);
    }
    if (stage !== "ended") {
      result.hidden = true;
      resultShown = false;
    }
  }
  shownStage = stage;
  shownDarkness = dark;
  dirty = false;
}

function syncResult(motion: boolean): void {
  const timing = game.timing(motion);
  if (timing.visible && !resultShown) {
    showResult();
    result.hidden = false;
    resultShown = true;
    againButton.focus();
  }
  againButton.setAttribute("aria-disabled", String(!timing.againEnabled));
  shareButton.setAttribute("aria-disabled", String(!timing.againEnabled));
}

function frame(now: number): void {
  const delta = last === null ? 0 : now - last;
  last = now;
  game.tick(delta);
  const motion = reduced.matches;
  const stage = game.stage;
  const dark = game.darkness(motion);

  if (stage !== shownStage || dark !== shownDarkness) dirty = true;
  if (stage === "title" || game.session === null) drawTitleField();
  else drawPlaying(game, now, dark, motion);
  syncStage(stage, dark);
  if (stage === "ended") syncResult(motion);
  requestAnimationFrame(frame);
}

scene.addEventListener("click", (e) => {
  if (game.stage === "title") return;
  const box = scene.getBoundingClientRect();
  const slot = hitSlot((e.clientX - box.left) / scale, (e.clientY - box.top) / scale);
  if (slot === null) return;
  // 押せたら沈み、押せなかった(使用中・終了後)ら震える。どちらも占有と終了だけで決まる。
  const placed = game.place(slot, reduced.matches);
  press = { slot, kind: placed ? "sink" : "shake", atMs: e.timeStamp };
  if (placed) dirty = true;
});
waitButton.addEventListener("click", () => {
  if (game.wait(reduced.matches)) dirty = true;
});
startButton.addEventListener("click", () => {
  if (game.start()) {
    dirty = true;
    bgm.unlock();
    bgm.startRun();
  }
});
for (const button of muteButtons) {
  button.addEventListener("click", () => {
    bgm.setMuted(muteKeeper.toggle());
    syncMute();
  });
}
document.addEventListener("visibilitychange", () => bgm.setHidden(document.hidden));
againButton.addEventListener("click", () => {
  if (game.again(reduced.matches)) {
    dirty = true;
    bgm.unlock();
    bgm.startRun();
  }
});
shareButton.addEventListener("click", () => {
  const served = game.session?.state.served;
  if (game.stage !== "ended" || served === undefined) return;
  shareClick(
    (url, target, features) => window.open(url, target, features),
    game.timing(reduced.matches).againEnabled,
    served,
    shareSite,
  );
});
againButton.textContent = texts.again;
shareButton.textContent = texts.share;
startButton.textContent = texts.start;
el("title-name-text").textContent = texts.title;
el("title-ruby").textContent = texts.titleRuby;
el("title-sub").textContent = texts.titleSub;
document.title = texts.title;
const accountView = initAccount(account, () => {
  if (account.user === null) ranked.drop();
  else void ranked.prefetch();
});
initRanking(new RankingBoard(client, wallClockMs), account);
addEventListener("resize", resize);
resize();
requestAnimationFrame(frame);
