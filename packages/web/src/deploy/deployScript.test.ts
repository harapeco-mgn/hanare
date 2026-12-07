import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/deploy-web.sh を子プロセスで動かす。pnpm と aws は、呼ばれた記録だけ残す偽物に差し替える。
const script = new URL("../../../../scripts/deploy-web.sh", import.meta.url).pathname;

let dir: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-test-"));
  log = join(dir, "calls.log");
  for (const name of ["pnpm", "aws"]) {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\n`);
    chmodSync(path, 0o755);
  }
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], env: Record<string, string> = {}) {
  const base: Record<string, string> = { PATH: `${dir}:/usr/bin:/bin` };
  return spawnSync("sh", [script, ...args], { env: { ...base, ...env }, encoding: "utf8" });
}
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);

describe("deploy-web.sh", () => {
  it("--dry-run はコマンドを順に表示し、pnpm も aws も呼ばない", () => {
    const r = run(["--dry-run", "example-bucket", "EXAMPLEID"]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      "+ pnpm --filter @hanare/web build",
      "+ aws s3 sync packages/web/dist s3://example-bucket --delete",
      "+ aws cloudfront create-invalidation --distribution-id EXAMPLEID --paths '/*'",
    ]);
    expect(calls()).toEqual([]);
  });

  it("実行時は ビルド → sync → invalidation の順に呼ぶ", () => {
    const r = run([], { BUCKET: "example-bucket", DIST_ID: "EXAMPLEID" });
    expect(r.status).toBe(0);
    expect(calls()).toEqual([
      "pnpm --filter @hanare/web build",
      "aws s3 sync packages/web/dist s3://example-bucket --delete",
      "aws cloudfront create-invalidation --distribution-id EXAMPLEID --paths /*",
    ]);
  });

  it("引数は環境変数より優先する", () => {
    const r = run(["--dry-run", "arg-bucket", "ARGID"], { BUCKET: "env-bucket", DIST_ID: "ENVID" });
    expect(r.stdout).toContain("s3://arg-bucket");
    expect(r.stdout).toContain("ARGID");
    expect(r.stdout).not.toContain("env-bucket");
  });

  it.each([
    ["両方未設定", [], {}],
    ["配信 ID だけ未設定", [], { BUCKET: "example-bucket" }],
    ["バケット名だけ未設定", [], { DIST_ID: "EXAMPLEID" }],
    ["dry-run でも未設定は失敗", ["--dry-run"], {}],
    ["空文字", [], { BUCKET: "", DIST_ID: "" }],
  ] as [string, string[], Record<string, string>][])(
    "%s なら何も実行せず非0で終わる",
    (_name, args, env) => {
      const r = run(args, env);
      expect(r.status).not.toBe(0);
      expect(calls()).toEqual([]);
    },
  );

  it.each([
    ["バケット名に空白や記号", "bad bucket;rm", "EXAMPLEID"],
    ["バケット名に大文字", "BadBucket", "EXAMPLEID"],
    ["配信 ID に記号", "example-bucket", "ID;x"],
  ])("%s は実行前に拒否する", (_name, bucket, id) => {
    const r = run([bucket, id]);
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual([]);
  });
});
