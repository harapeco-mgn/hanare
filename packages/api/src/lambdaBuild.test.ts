import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// 本番で「Dynamic require of "node:https" is not supported」で起動時に落ちたことの再発防止。
// 実際にビルドした dist/lambda.mjs(Lambda に上げるのと同じ 1 ファイル)を Node.js で読み込み、
// 関数URL 形式(payload v2)のイベントで /api/health を呼ぶ。AWS には接続しない(/health は何も呼ばない)。
const apiDir = new URL("../", import.meta.url).pathname;

const SMOKE = `
const mod = await import(process.env.LAMBDA_FILE);
const event = {
  version: "2.0",
  rawPath: "/api/health",
  rawQueryString: "",
  headers: {},
  requestContext: { http: { method: "GET", path: "/api/health" } },
  isBase64Encoded: false,
};
const res = await mod.handler(event, {});
console.log(JSON.stringify({ statusCode: res.statusCode, body: res.body }));
`;

// build.test.ts が dist/lambda.mjs を作り直すので、こちらは一時ディレクトリに出して並列実行でも衝突させない。
const outDir = mkdtempSync(join(tmpdir(), "hanare-lambda-"));
afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("Lambda 用のビルド成果物", () => {
  it("ビルドした lambda.mjs を読み込めて、関数URL 形式のイベントに答える", () => {
    const build = spawnSync("node", ["build.mjs"], {
      cwd: apiDir,
      encoding: "utf8",
      env: { ...process.env, OUT_DIR: outDir },
    });
    expect(build.status, build.stderr).toBe(0);

    const run = spawnSync("node", ["--input-type=module", "-e", SMOKE], {
      cwd: apiDir,
      encoding: "utf8",
      env: { ...process.env, LAMBDA_FILE: join(outDir, "lambda.mjs") },
    });
    expect(run.status, run.stderr).toBe(0);
    const out = JSON.parse(run.stdout.trim().split("\n").pop() ?? "") as {
      statusCode: number;
      body: string;
    };
    expect(out.statusCode).toBe(200);
    const body = JSON.parse(out.body) as { ok: boolean; ruleVersion: unknown };
    expect(body.ok).toBe(true);
    expect(body.ruleVersion).toBeDefined();
  }, 60_000);
});
