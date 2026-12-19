#!/usr/bin/env node
// 自動プレイでバランスを測る(テストとは別。ルールを変える前後で同じ種の数を回して比べる)。
//   node scripts/balance.mjs [--games 3000] [--rules packages/rules] [--cap 300]
// 方策は 2 つ。どちらも、案内する前に step で 1 手先を試し、終わらない置き場所だけを選ぶ
// (神頼みの結果も種から決まるので、先読みは確定した結果を見ている。人より強い目安)。
//   random : 終わらない置き場所から、種つきの乱数で選ぶ
//   greedy : 終わらない置き場所のうち、次の受付の人の「終わらない置き場所」が最も多くなるものを選ぶ
// 終わらない置き場所が無いときは「待たせる」(3回目で終わる)。
// 指標: 平均の点数、平均のターン、30/60 ターンに届いた割合、手番のうち置き場所が無かった割合。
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
const { createInitialState, step, PLACE_COUNT } = rules;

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
  for (let p = 0; p < PLACE_COUNT; p++) {
    const r = step(state, p);
    if (r.valid && r.state.ended === null) out.push({ place: p, next: r.state });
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

function playOne(seed, policy) {
  const rng = makeRng(seed + 7919);
  let state = createInitialState(seed);
  let stuck = 0;
  let moves = 0;
  while (state.ended === null && state.turn < cap) {
    const place = policy(state, rng);
    moves++;
    if (place === null) {
      stuck++;
      state = step(state, "w").state;
    } else {
      state = step(state, place).state;
    }
  }
  return { score: state.served, turns: state.turn, stuck, moves, ended: state.ended !== null };
}

const rows = [];
for (const [name, policy] of Object.entries(policies)) {
  let score = 0;
  let turns = 0;
  let stuck = 0;
  let moves = 0;
  let reach30 = 0;
  let reach60 = 0;
  let capped = 0;
  for (let seed = 1; seed <= games; seed++) {
    const r = playOne(seed, policy);
    score += r.score;
    turns += r.turns;
    stuck += r.stuck;
    moves += r.moves;
    if (r.turns >= 30) reach30++;
    if (r.turns >= 60) reach60++;
    if (!r.ended) capped++;
  }
  rows.push({
    方策: name,
    平均点: (score / games).toFixed(2),
    平均ターン: (turns / games).toFixed(2),
    "30到達": `${((reach30 / games) * 100).toFixed(1)}%`,
    "60到達": `${((reach60 / games) * 100).toFixed(1)}%`,
    置き場所なし率: `${((stuck / moves) * 100).toFixed(1)}%`,
    上限到達: `${((capped / games) * 100).toFixed(1)}%`,
  });
}
console.log(`games=${games} cap=${cap} rules=${path.relative(process.cwd(), rulesDir) || "."}`);
console.table(rows);
