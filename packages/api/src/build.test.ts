import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(pkgDir, "dist");

describe("esbuild の出力(Lambda 用)", () => {
  beforeAll(() => {
    execFileSync("pnpm", ["--config.verify-deps-before-run=false", "run", "build"], {
      cwd: pkgDir,
      stdio: "pipe",
    });
  }, 60_000);

  it("lambda.mjs の 1 ファイルだけができる", () => {
    expect(readdirSync(distDir).filter((f) => f.startsWith("lambda"))).toEqual(["lambda.mjs"]);
  });

  it("@hanare/rules が取り込まれ、実行時の import として残らない", () => {
    const code = readFileSync(join(distDir, "lambda.mjs"), "utf8");
    expect(code).toContain("RULE_VERSION");
    expect(code).not.toMatch(/from\s*["']@hanare\/rules["']/);
    expect(code).not.toMatch(/from\s*["']hono/);
  });

  it("ハンドラを export している", () => {
    const code = readFileSync(join(distDir, "lambda.mjs"), "utf8");
    expect(code).toMatch(/export\s*\{[^}]*\bhandler\b/);
  });
});
