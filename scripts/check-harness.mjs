#!/usr/bin/env node
// ハーネスの機械チェック(CLAUDE.md「表現」「ルールの計算」を人の注意力に頼らず守らせる)。
//   node scripts/check-harness.mjs                       ... 作業ツリーのファイルを検査
//   node scripts/check-harness.mjs --commits <範囲>       ... コミットメッセージも検査(CI 用)
//
// 1. 禁止語: CLAUDE.md の禁止語が、コード・コメント・テスト名・文書・コミットメッセージに無いこと
// 2. 純粋性: packages/rules/src(テスト以外)に非決定的な API が無いこと(ESLint と二重で守る)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// 禁止語そのものはリポジトリに置かない(語の一覧が場面を言い当ててしまうため)。
//   CI   : Secret FORBIDDEN_WORDS(カンマ区切り)
//   手元 : scripts/forbidden-words.txt(1行1語。.gitignore 済み)
// どちらも無ければ失敗させる(検査できないまま緑にしない)。
// CI のログは公開されうるので、CI では語そのものを出さず番号で示す。
const IN_CI = Boolean(process.env.CI);
function loadForbidden() {
  const fromEnv = process.env.FORBIDDEN_WORDS;
  const raw =
    fromEnv && fromEnv.trim() !== ""
      ? fromEnv.split(",")
      : existsSync("scripts/forbidden-words.txt")
        ? readFileSync("scripts/forbidden-words.txt", "utf8").split("\n")
        : null;
  if (raw === null) {
    console.error(
      "check-harness: 禁止語リストがありません。Secret FORBIDDEN_WORDS か scripts/forbidden-words.txt を用意してください",
    );
    process.exit(2);
  }
  const words = raw.map((w) => w.trim()).filter((w) => w !== "" && !w.startsWith("#"));
  if (words.length === 0) {
    console.error("check-harness: 禁止語リストが空です");
    process.exit(2);
  }
  return words;
}
const FORBIDDEN = loadForbidden();
const label = (word) => (IN_CI ? `#${FORBIDDEN.indexOf(word) + 1}` : `「${word}」`);
const IMPURE = [
  /Math\s*\.\s*random/,
  /Date\s*\.\s*now/,
  /new\s+Date\s*\(/,
  /performance\s*\.\s*now/,
  /crypto\s*\.\s*(randomUUID|getRandomValues)/,
];

// 禁止語そのものを書く場所(このスクリプト、CLAUDE.md、設計書、ハーネス設定)は検査から外す
const EXEMPT = [
  /^scripts\/check-harness\.mjs$/,
  /^CLAUDE\.md$/,
  /^docs\/design\.md$/,
  /^\.claude\//,
  /^pnpm-lock\.yaml$/,
];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const problems = [];

const files = git("ls-files", "-co", "--exclude-standard")
  .split("\n")
  .filter(Boolean)
  .filter((f) => !EXEMPT.some((re) => re.test(f)));

for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const word of FORBIDDEN) {
      if (line.includes(word)) problems.push(`禁止語${label(word)}: ${file}:${i + 1}`);
    }
    const isRulesSource = file.startsWith("packages/rules/src/") && !file.endsWith(".test.ts");
    if (isRulesSource && IMPURE.some((re) => re.test(line))) {
      problems.push(`rules に非決定的な API: ${file}:${i + 1}`);
    }
  });
}

const rangeAt = process.argv.indexOf("--commits");
if (rangeAt !== -1) {
  const range = process.argv[rangeAt + 1];
  if (!range) {
    console.error("--commits には範囲(例: origin/main..HEAD)が必要です");
    process.exit(2);
  }
  const log = git("log", "--format=%H%x00%B%x01", range);
  for (const entry of log.split("\x01").filter((s) => s.trim())) {
    const [hash, body = ""] = entry.trim().split("\0");
    for (const word of FORBIDDEN) {
      if (body.includes(word)) problems.push(`禁止語${label(word)}: コミット ${hash?.slice(0, 7)}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`check-harness: ${problems.length} 件の違反\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`check-harness: OK(${files.length} ファイルを検査)`);
