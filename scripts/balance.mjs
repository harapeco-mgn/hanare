#!/usr/bin/env node
// 自動プレイでバランスを測る(テストとは別。ルールを変える前後で同じ種の数を回して比べる)。
//   node scripts/balance.mjs [--games 3000] [--rules packages/rules] [--cap 300] [--stage score|line8|line5|ring6]
// 方策は 2 つ。どちらも、案内する前に step で 1 手先を試し、終わらない置き場所だけを選ぶ
// (神頼みの結果も種から決まるので、先読みは確定した結果を見ている。人より強い目安)。
//   random : 終わらない置き場所から、種つきの乱数で選ぶ
//   greedy : 終わらない置き場所のうち、次の受付の人の「終わらない置き場所」が最も多くなるものを選ぶ
// 終わらない置き場所が無いときは「待たせる」(3回目で終わる)。
// 指標: 平均の点数、平均のターン、30/60 ターンに届いた割合、手番のうち置き場所が無かった割合。
// 段階別(序盤 0〜7 / 中盤 8〜19 / 終盤 20 以上。ここでは state.turn で分ける。抽選は案内した人数で決まるので、
// 待たせるとターンの数え方と少しずれる。目安として見る): 手番のうち置き場所が無かった割合と、
// その段階で終わった割合(入った中での割合と、1 手あたりの割合)。「中盤まで易しく終盤で難しい」かを見る。
// rules の TypeScript は esbuild でその場で 1 つにまとめて読む(依存を足さない: api が持つ esbuild を借りる)。
import { createRequire } from "node:module";
import path from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? fallback : args[i + 1];
};
const games = Number(opt("games", "3000"));
const cap = Number(opt("cap", "300"));
// score はステージを持たないスコアアタック(既定)。ほかはステージ制(規定人数でクリア)。
const stageId = opt("stage", "score");
const stageArg = stageId === "score" ? undefined : stageId;
const rulesDir = path.resolve(opt("rules", "packages/rules"));

const require = createRequire(path.resolve("packages/api/package.json"));
const esbuild = require("esbuild");
const built = await esbuild.build({
  entryPoints: [path.join(rulesDir, "src/index.ts")],
  bundle: true,
  write: false,
  format: "esm",
  platform: "neutral",
});
const code = built.outputFiles[0].text;
const rules = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const { createInitialState, step, STAGES } = rules;
// 古い rules(--rules で別の版を比べるとき)にはステージが無い。基準だけ受ける。
if (!STAGES && stageArg !== undefined) throw new Error("この rules にはステージがありません");
if (STAGES && stageArg !== undefined && !Object.hasOwn(STAGES, stageArg))
  throw new Error(`知らないステージ: ${stageId}`);
const def = stageArg === undefined ? null : STAGES[stageArg];
const placeCount = def ? def.placeCount : rules.PLACE_COUNT;
const clearAt = def ? def.clearAt : null;
const isFailure = (state) => state.ended !== null && state.ended.reason !== "cleared";

/** 種つきの小さな乱数(方策の選択用。ルールの乱数とは別)。 */
function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function safePlaces(state) {
  const out = [];
  for (let p = 0; p < placeCount; p++) {
    const r = step(state, p);
    if (r.valid && !isFailure(r.state)) out.push({ place: p, next: r.state });
  }
  return out;
}

const policies = {
  random(state, rng) {
    const safe = safePlaces(state);
    if (safe.length === 0) return null;
    return safe[Math.floor(rng() * safe.length)].place;
  },
  greedy(state) {
    const safe = safePlaces(state);
    if (safe.length === 0) return null;
    let best = safe[0];
    let bestCount = -1;
    for (const c of safe) {
      const count = safePlaces(c.next).length;
      if (count > bestCount) {
        best = c;
        bestCount = count;
      }
    }
    return best.place;
  },
};

const PHASE_NAMES = ["序盤", "中盤", "終盤"];
const phaseOf = (turn) => (turn < 8 ? 0 : turn < 20 ? 1 : 2);

function playOne(seed, policy) {
  const rng = makeRng(seed + 7919);
  let state = createInitialState(seed, stageArg);
  let stuck = 0;
  let moves = 0;
  const phaseMoves = [0, 0, 0];
  const phaseStuck = [0, 0, 0];
  while (state.ended === null && state.turn < cap) {
    const place = policy(state, rng);
    const ph = phaseOf(state.turn);
    moves++;
    phaseMoves[ph]++;
    if (place === null) {
      stuck++;
      phaseStuck[ph]++;
      state = step(state, "w").state;
    } else {
      state = step(state, place).state;
    }
  }
  return {
    score: state.served,
    turns: state.turn,
    stuck,
    moves,
    ended: isFailure(state),
    cleared: state.ended !== null && state.ended.reason === "cleared",
    phaseMoves,
    phaseStuck,
    endPhase: isFailure(state) ? phaseOf(state.turn) : -1,
  };
}

const rows = [];
const phaseRows = [];
for (const [name, policy] of Object.entries(policies)) {
  let score = 0;
  let turns = 0;
  let stuck = 0;
  let moves = 0;
  let reach30 = 0;
  let reach60 = 0;
  let capped = 0;
  let cleared = 0;
  const pMoves = [0, 0, 0];
  const pStuck = [0, 0, 0];
  const pEnd = [0, 0, 0];
  const pEnter = [0, 0, 0];
  for (let seed = 1; seed <= games; seed++) {
    const r = playOne(seed, policy);
    score += r.score;
    turns += r.turns;
    stuck += r.stuck;
    moves += r.moves;
    if (r.turns >= 30) reach30++;
    if (r.turns >= 60) reach60++;
    if (r.cleared) cleared++;
    if (!r.ended && !r.cleared) capped++;
    for (let k = 0; k < 3; k++) {
      pMoves[k] += r.phaseMoves[k];
      pStuck[k] += r.phaseStuck[k];
      if (r.phaseMoves[k] > 0) pEnter[k]++;
      if (r.endPhase === k) pEnd[k]++;
    }
  }
  for (let k = 0; k < 3; k++) {
    phaseRows.push({
      方策: name,
      段階: PHASE_NAMES[k],
      置き場所なし率: pMoves[k] === 0 ? "-" : `${((pStuck[k] / pMoves[k]) * 100).toFixed(1)}%`,
      入った中で終わった割合:
        pEnter[k] === 0 ? "-" : `${((pEnd[k] / pEnter[k]) * 100).toFixed(1)}%`,
      "1手あたり終わる割合": pMoves[k] === 0 ? "-" : `${((pEnd[k] / pMoves[k]) * 100).toFixed(2)}%`,
    });
  }
  rows.push({
    方策: name,
    平均点: (score / games).toFixed(2),
    平均ターン: (turns / games).toFixed(2),
    "30到達": `${((reach30 / games) * 100).toFixed(1)}%`,
    "60到達": `${((reach60 / games) * 100).toFixed(1)}%`,
    置き場所なし率: `${((stuck / moves) * 100).toFixed(1)}%`,
    ...(clearAt === null
      ? {}
      : { [`規定${clearAt}人に達した割合`]: `${((cleared / games) * 100).toFixed(1)}%` }),
    上限到達: `${((capped / games) * 100).toFixed(1)}%`,
  });
}
console.log(
  `stage=${stageId} games=${games} cap=${cap} rules=${path.relative(process.cwd(), rulesDir) || "."}`,
);
console.table(rows);
console.table(phaseRows);
