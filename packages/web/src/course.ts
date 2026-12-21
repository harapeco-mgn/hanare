import { STAGE_IDS, isStageId, type EndReason, type StageId } from "@hanare/rules";
import { LAYOUTS, DEFAULT_LAYOUT, type Layout } from "./layout";
import { texts } from "./texts";

/** 遊び方。スコアアタック(従来)か、ステージ。 */
export type Mode =
  { readonly kind: "attack" } | { readonly kind: "stage"; readonly stage: StageId };

export const ATTACK: Mode = { kind: "attack" };

export function stageMode(stage: StageId): Mode {
  return { kind: "stage", stage };
}

/** ステージ制のとき、ルールに渡すステージ。スコアアタックは undefined。 */
export function stageOfMode(mode: Mode): StageId | undefined {
  return mode.kind === "stage" ? mode.stage : undefined;
}

export function layoutOfMode(mode: Mode): Layout {
  return mode.kind === "stage" ? LAYOUTS[mode.stage] : DEFAULT_LAYOUT;
}

export function sameMode(a: Mode, b: Mode): boolean {
  return a.kind === b.kind && stageOfMode(a) === stageOfMode(b);
}

/** 次のステージ(1→2→3 の順)。最後のステージの次はない。 */
export function nextStage(stage: StageId): StageId | null {
  const at = STAGE_IDS.indexOf(stage);
  if (at < 0) return null;
  return STAGE_IDS[at + 1] ?? null;
}

/** 規定人数に達して終わったステージ。それ以外の終わり方では次へ進めない。 */
export function clearedStage(mode: Mode, reason: EndReason | null): StageId | null {
  return mode.kind === "stage" && reason === "cleared" ? mode.stage : null;
}

/** 終わったあと「次へ」で始める遊び方。クリアしたステージにだけ、次のステージがあれば返す。 */
export function nextAfterEnd(mode: Mode, reason: EndReason | null): Mode | null {
  const cleared = clearedStage(mode, reason);
  if (cleared === null) return null;
  const next = nextStage(cleared);
  return next === null ? null : stageMode(next);
}

/** ステージの画面名の番号(1 から)。 */
export function stageNumber(stage: StageId): number {
  return STAGE_IDS.indexOf(stage) + 1;
}

export interface StageButton {
  readonly stage: StageId;
  readonly text: string;
  readonly label: string;
}

/** タイトルのステージ選びの 1 つ分。クリア済みは「済」を添える。規定人数などは出さない。 */
export function stageButtons(cleared: ReadonlySet<StageId>): readonly StageButton[] {
  return STAGE_IDS.map((stage) => {
    const name = texts.stageName(stageNumber(stage));
    const done = cleared.has(stage);
    return {
      stage,
      text: done ? `${name} ${texts.clearedMark}` : name,
      label: done ? `${name} ${texts.clearedLabel}` : name,
    };
  });
}

/** 保存された文字列から、クリア済みのステージを読む。知らない名前は捨てる。 */
export function parseCleared(raw: unknown): Set<StageId> {
  const out = new Set<StageId>();
  if (typeof raw !== "string" || raw.length > 64) return out;
  for (const part of raw.split(",")) if (isStageId(part)) out.add(part);
  return out;
}
