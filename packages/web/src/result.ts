import type { EndReason } from "@hanare/rules";
import type { BestResult } from "./best";
import { texts } from "./texts";

export interface ResultText {
  readonly heading: string;
  /** 隣り合いの終わりと、規定人数に達した終わりは本文なし。 */
  readonly body: string | null;
  readonly served: string;
  readonly best: string | null;
  readonly bestUpdated: string | null;
}

export function headingOf(reason: EndReason): string {
  if (reason === "turned") return texts.endTurned;
  if (reason === "cleared") return texts.endCleared;
  return reason === "timeout" ? texts.endTimeout : texts.endExhausted;
}

function bodyOf(reason: EndReason): string | null {
  if (reason === "turned" || reason === "cleared") return null;
  return reason === "timeout" ? texts.bodyTimeout : texts.bodyExhausted;
}

/** 終了理由・摘み終えた人の数・ベストから、結果の文を作る。原因の区画は受け取らない。 */
export function resultText(reason: EndReason, served: number, best: BestResult): ResultText {
  return {
    heading: headingOf(reason),
    body: bodyOf(reason),
    served: texts.served(served),
    best: best.best === null ? null : texts.best(best.best),
    bestUpdated: best.improved ? texts.bestUpdated : null,
  };
}
