import type { EndReason } from "@hanare/rules";
import type { Stage } from "./progress";

/** 曲のデータと、時刻から音を引く純粋な関数。時計は外から数字で受け取る。 */

export const LOOP_BEATS = 16;
export const BPM = 76;
export const BEAT_SEC = 60 / BPM;
export const LOOP_SEC = LOOP_BEATS * BEAT_SEC;

export const MASTER_GAIN_DEFAULT = 0.12;
export const MASTER_GAIN_MAX = 0.2;

export type Wave = "triangle" | "sine";

export interface NoteDef {
  /** ループの頭からの拍位置。 */
  readonly beat: number;
  readonly len: number;
  readonly midi: number;
}

/** 旋律(三角波)。13〜16 拍は休み(3 拍)。 */
export const MELODY: readonly NoteDef[] = [
  { beat: 0, len: 1.5, midi: 64 },
  { beat: 2, len: 1, midi: 67 },
  { beat: 3, len: 1, midi: 64 },
  { beat: 4, len: 2, midi: 62 },
  { beat: 6.5, len: 1, midi: 60 },
  { beat: 8, len: 1.5, midi: 67 },
  { beat: 10, len: 1, midi: 69 },
  { beat: 11, len: 1, midi: 67 },
  { beat: 12, len: 1, midi: 64 },
];

/** 低音(正弦波)。 */
export const BASS: readonly NoteDef[] = [
  { beat: 0, len: 4, midi: 48 },
  { beat: 4, len: 4, midi: 43 },
  { beat: 8, len: 4, midi: 45 },
  { beat: 12, len: 4, midi: 43 },
];

const MELODY_PEAK = 0.4;
const BASS_PEAK = 0.3;

export interface ScheduledNote {
  /** 曲の頭を 0 とした絶対の秒。 */
  readonly startSec: number;
  readonly durSec: number;
  readonly hz: number;
  readonly wave: Wave;
  readonly peak: number;
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

interface Voice {
  readonly def: NoteDef;
  readonly wave: Wave;
  readonly peak: number;
}

// 開始の拍の昇順(同じ拍なら旋律が先)に並べる。窓の連結が全体と一致するための決まり。
const VOICES: readonly Voice[] = [
  ...MELODY.map((def): Voice => ({ def, wave: "triangle", peak: MELODY_PEAK })),
  ...BASS.map((def): Voice => ({ def, wave: "sine", peak: BASS_PEAK })),
].sort((a, b) => a.def.beat - b.def.beat);

/** 一度に引く窓の上限(秒)。これを超える窓は空。 */
const MAX_SPAN_SEC = 3600;
const MAX_TIME_SEC = 1e7;

/**
 * 半開区間 [fromSec, toSec) に始まる音を、開始の時刻の昇順で返す。
 * 範囲外・非有限・逆転・広すぎる窓は空(例外を出さない)。
 */
export function notesInWindow(fromSec: number, toSec: number): ScheduledNote[] {
  if (typeof fromSec !== "number" || typeof toSec !== "number") return [];
  if (!Number.isFinite(fromSec) || !Number.isFinite(toSec)) return [];
  if (fromSec < 0 || toSec > MAX_TIME_SEC || toSec <= fromSec) return [];
  if (toSec - fromSec > MAX_SPAN_SEC) return [];
  const out: ScheduledNote[] = [];
  const firstLoop = Math.floor(fromSec / LOOP_SEC);
  const lastLoop = Math.floor(toSec / LOOP_SEC);
  for (let k = Math.max(0, firstLoop - 1); k <= lastLoop + 1; k++) {
    for (const v of VOICES) {
      const startSec = k * LOOP_SEC + v.def.beat * BEAT_SEC;
      if (startSec < fromSec || startSec >= toSec) continue;
      out.push({
        startSec,
        durSec: v.def.len * BEAT_SEC,
        hz: midiToHz(v.def.midi),
        wave: v.wave,
        peak: v.peak,
      });
    }
  }
  return out;
}

export interface BgmPlanInput {
  readonly stage: Stage;
  readonly muted: boolean;
  readonly hidden: boolean;
  readonly reason: EndReason | null;
}

export interface BgmPlan {
  /** 今、音が出ているはずか。 */
  readonly play: boolean;
  /** 終わりで無音まで下げる秒数。 */
  readonly fadeSec: number;
}

const FADE_TURNED_SEC = 0.15;
const FADE_OTHER_SEC = 0.6;

export function bgmPlan(input: BgmPlanInput): BgmPlan {
  return {
    play: input.stage === "playing" && !input.muted && !input.hidden,
    fadeSec: input.reason === "turned" ? FADE_TURNED_SEC : FADE_OTHER_SEC,
  };
}
