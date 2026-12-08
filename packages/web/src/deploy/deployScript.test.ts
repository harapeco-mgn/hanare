import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/deploy-web.sh を子プロセスで動かす。pnpm と aws は、呼ばれた記録だけ残す偽物に差し替える。
// スクリプトは自分の親ディレクトリをリポジトリのルートとみなすので、一時ディレクトリにコピーして動かす(本物の dist に触れない)。
const realScript = new URL("../../../../scripts/deploy-web.sh", import.meta.url).pathname;

let dir: string;
let root: string;
let script: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-test-"));
  log = join(dir, "calls.log");
  root = join(dir, "root");
  mkdirSync(join(root, "scripts"), { recursive: true });
  script = join(root, "scripts", "deploy-web.sh");
  copyFileSync(realScript, script);
  // 偽の pnpm は、FAKE_NO_DIST が無ければ dist/index.html を作る(ビルドの代わり)
  const pnpmBody = `echo "pnpm $*" >> "${log}"
if [ -z "\${FAKE_NO_DIST:-}" ]; then
  mkdir -p "${root}/packages/web/dist" && echo x > "${root}/packages/web/dist/index.html"
fi
if [ -n "\${FAKE_EMPTY_DIST:-}" ]; then
  mkdir -p "${root}/packages/web/dist" && rm -f "${root}/packages/web/dist/index.html"
fi
`;
  writeFileSync(join(dir, "pnpm"), `#!/bin/sh\n${pnpmBody}`);
  writeFileSync(join(dir, "aws"), `#!/bin/sh\necho "aws $*" >> "${log}"\n`);
  for (const name of ["pnpm", "aws"]) chmodSync(join(dir, name), 0o755);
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
      "宛先: example-bucket / EXAMPLEID",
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

  it("実行前に宛先を表示する(環境変数からでも)", () => {
    const r = run([], { BUCKET: "env-bucket", DIST_ID: "ENVID" });
    expect(r.stdout.split("\n")[0]).toBe("宛先: env-bucket / ENVID");
  });

  it("ビルド後に dist/index.html が無ければ aws を呼ばず非0で終わる", () => {
    const r = run(["example-bucket", "EXAMPLEID"], { FAKE_NO_DIST: "1" });
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(["pnpm --filter @hanare/web build"]);
  });

  it("dist はあるが index.html が無い場合も aws を呼ばない", () => {
    mkdirSync(join(root, "packages/web/dist"), { recursive: true });
    writeFileSync(join(root, "packages/web/dist/other.txt"), "x");
    const r = run(["example-bucket", "EXAMPLEID"], { FAKE_NO_DIST: "1" });
    expect(r.status).not.toBe(0);
    expect(calls().some((c) => c.startsWith("aws"))).toBe(false);
  });

  it("ビルドが index.html を消した場合も aws を呼ばない", () => {
    const r = run(["example-bucket", "EXAMPLEID"], { FAKE_EMPTY_DIST: "1" });
    expect(r.status).not.toBe(0);
    expect(calls().some((c) => c.startsWith("aws"))).toBe(false);
  });
});
