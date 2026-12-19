/**
 * ステージの定義。区画の数・近接の表・規定人数を、純粋なデータとして持つ。
 * 区画は 0〜(区画数 - 1)、温室は区画数の番号(区画の並びには含めない。近接にも数えない)。
 * 近接の表は、区画ごとに隣り合う区画の番号を昇順で並べたもの。対称であること(a の表に b があれば b の表に a がある)。
 */
export type StageId = "line8" | "line5" | "ring6";

export interface StageDef {
  readonly id: StageId;
  readonly slotCount: number;
  /** 温室の番号(区画数と同じ)。 */
  readonly greenhouse: number;
  /** 区画 + 温室の数。 */
  readonly placeCount: number;
  /** 区画ごとの、隣り合う区画(昇順)。 */
  readonly adjacency: readonly (readonly number[])[];
  /** 規定人数。帰った人がこの数に達したらクリア。null はクリアのないステージ(スコアアタック)。 */
  readonly clearAt: number | null;
}

/** 1 列に n 区画。両端はつながらない。 */
function lineTable(n: number): number[][] {
  return Array.from({ length: n }, (_, i) => [i - 1, i + 1].filter((k) => k >= 0 && k < n));
}

/** n 区画の円環。端がつながる(0 と n-1 が隣り合う)。n は 3 以上。 */
function ringTable(n: number): number[][] {
  return Array.from({ length: n }, (_, i) => [(i + n - 1) % n, (i + 1) % n].sort((a, b) => a - b));
}

function define(
  id: StageId,
  adjacency: readonly (readonly number[])[],
  clearAt: number | null,
): StageDef {
  return {
    id,
    slotCount: adjacency.length,
    greenhouse: adjacency.length,
    placeCount: adjacency.length + 1,
    adjacency,
    clearAt,
  };
}

/**
 * ステージを持たない遊び方(スコアアタック)の盤面。8 区画の 1 列で、規定人数はない(クリアで終わらない)。
 * ステージ制の line8 と並びは同じで、違いは規定人数だけ。
 */
export const SCORE_ATTACK: StageDef = define("line8", lineTable(8), null);

/**
 * ステージ制のステージ。数字(区画数・規定人数)は pnpm balance の目安からの案で、人が確認するまで確定ではない。
 * 難しさの順に、1 列 8 区画 → 1 列 5 区画 → 円形 6 区画。
 */
export const STAGES: Readonly<Record<StageId, StageDef>> = {
  line8: define("line8", lineTable(8), 15),
  line5: define("line5", lineTable(5), 12),
  ring6: define("ring6", ringTable(6), 15),
};

export const STAGE_IDS: readonly StageId[] = ["line8", "line5", "ring6"];

export function isStageId(value: unknown): value is StageId {
  return typeof value === "string" && Object.hasOwn(STAGES, value);
}

/** 状態が持つステージの定義(持たなければスコアアタックの盤面)。 */
export function stageOf(stage: StageId | undefined): StageDef {
  return stage === undefined ? SCORE_ATTACK : STAGES[stage];
}
