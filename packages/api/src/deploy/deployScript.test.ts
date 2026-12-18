import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/deploy-api.sh を子プロセスで動かす。pnpm・aws・zip は、呼ばれた記録だけ残す偽物に差し替える。
// スクリプトは自分の親ディレクトリをリポジトリのルートとみなすので、一時ディレクトリにコピーして動かす。
const realScript = new URL("../../../../scripts/deploy-api.sh", import.meta.url).pathname;

const GOOD_CONFIG =
  "$LATEST\t2026-12-18T00:00:00.000+0000\tlambda.handler\tnodejs22.x\tSuccessful\tabc=";

let dir: string;
let root: string;
let script: string;
let log: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "deploy-api-test-"));
  log = join(dir, "calls.log");
  root = join(dir, "root");
  mkdirSync(join(root, "scripts"), { recursive: true });
  script = join(root, "scripts", "deploy-api.sh");
  copyFileSync(realScript, script);
  // 偽の pnpm は、FAKE_NO_ARTIFACT が無ければ成果物を作る(ビルドの代わり)
  writeFileSync(
    join(dir, "pnpm"),
    `#!/bin/sh
echo "pnpm $*" >> "${log}"
if [ -n "\${FAKE_EMPTY_ARTIFACT:-}" ]; then
  mkdir -p "${root}/packages/api/dist" && : > "${root}/packages/api/dist/lambda.mjs"
elif [ -z "\${FAKE_NO_ARTIFACT:-}" ]; then
  mkdir -p "${root}/packages/api/dist" && echo x > "${root}/packages/api/dist/lambda.mjs"
fi
`,
  );
  // 偽の zip は、最後から 2 番目の引数(zip 先)に中身を作る
  writeFileSync(
    join(dir, "zip"),
    `#!/bin/sh
echo "zip $*" >> "${log}"
for a in "$@"; do out="$a"; done
for a in "$@"; do last="$prev"; prev="$a"; done
dest="$last"
if [ -n "\${FAKE_ZIP_FAIL:-}" ]; then
  echo "zip: boom" >&2
  exit 1
elif [ -n "\${FAKE_ZIP_MB:-}" ]; then
  dd if=/dev/zero of="$dest" bs=1048576 count="$FAKE_ZIP_MB" 2>/dev/null
elif [ -z "\${FAKE_ZIP_EMPTY:-}" ]; then
  echo z > "$dest"
fi
`,
  );
  // 偽の aws は、get-function-configuration のときだけ FAKE_CONFIG を返す
  writeFileSync(
    join(dir, "aws"),
    `#!/bin/sh
echo "aws $*" >> "${log}"
if [ -n "\${FAKE_AWS_FAIL:-}" ]; then
  echo "aws: boom" >&2
  exit 1
fi
# --query が無い update-function-code は、環境変数入りの全体を返す(本物と同じ)。--query があれば項目だけ返す
case "$*" in
  *update-function-code*--query*) echo InProgress ;;
  *update-function-code*) echo '{"Environment":{"Variables":{"NAME_BLOCKLIST":"SECRETVALUE","SESSION_KEY_PARAM":"SECRETVALUE"}}}' ;;
  *get-function-configuration*) printf '%s\\n' "\${FAKE_CONFIG-${GOOD_CONFIG.replace(/\$/g, "\\$")}}" ;;
esac
`,
  );
  for (const name of ["pnpm", "aws", "zip"]) chmodSync(join(dir, name), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], env: Record<string, string> = {}, path = `${dir}:/usr/bin:/bin`) {
  const base: Record<string, string> = { PATH: path };
  return spawnSync("/bin/sh", [script, ...args], { env: { ...base, ...env }, encoding: "utf8" });
}
const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
const awsCalls = () => calls().filter((c) => c.startsWith("aws"));

describe("deploy-api.sh", () => {
  it("--dry-run はコマンドを順に表示し、pnpm・zip・aws を呼ばない", () => {
    const r = run(["--dry-run", "example-fn"]);
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      "宛先: example-fn",
      "+ pnpm --filter @hanare/api build",
      "+ zip -q -j /tmp/hanare-api-deploy.XXXXXX/function.zip packages/api/dist/lambda.mjs",
      "+ aws lambda update-function-code --function-name example-fn --zip-file fileb:///tmp/hanare-api-deploy.XXXXXX/function.zip --no-cli-pager --query LastUpdateStatus --output text",
      "+ aws lambda wait function-updated --function-name example-fn --no-cli-pager",
      "+ aws lambda get-function-configuration --function-name example-fn --no-cli-pager --query '[Version,LastModified,Handler,Runtime,LastUpdateStatus,CodeSha256]' --output text",
    ]);
    expect(calls()).toEqual([]);
  });

  it("--publish も --delete も含まない", () => {
    const r = run(["--dry-run", "example-fn"]);
    expect(r.stdout).not.toContain("--publish");
    expect(r.stdout).not.toContain("--delete");
  });

  it("実行時は build → zip → update → wait → get の順に呼ぶ", () => {
    const r = run(["example-fn"]);
    expect(r.status).toBe(0);
    const c = calls();
    expect(c[0]).toBe("pnpm --filter @hanare/api build");
    expect(c[1]).toMatch(/^zip -q -j .*\/function\.zip packages\/api\/dist\/lambda\.mjs$/);
    expect(c[2]).toMatch(
      /^aws lambda update-function-code --function-name example-fn --zip-file fileb:\/\/.*\/function\.zip /,
    );
    expect(c[3]).toBe("aws lambda wait function-updated --function-name example-fn --no-cli-pager");
    expect(c[4]).toMatch(/^aws lambda get-function-configuration --function-name example-fn /);
    expect(c).toHaveLength(5);
    expect(r.stdout).toContain("版: $LATEST");
    expect(r.stdout).toContain("ハンドラ: lambda.handler");
    expect(r.stdout).toContain("ランタイム: nodejs22.x");
    expect(r.stdout).toContain("最終更新: 2026-12-18");
  });

  it("引数は環境変数より優先する", () => {
    const r = run(["--dry-run", "arg-fn"], { FUNCTION_NAME: "env-fn" });
    expect(r.stdout).toContain("--function-name arg-fn");
    expect(r.stdout).not.toContain("env-fn");
  });

  it("環境変数だけでも動き、宛先を表示する", () => {
    const r = run([], { FUNCTION_NAME: "env-fn" });
    expect(r.status).toBe(0);
    expect(r.stdout.split("\n")[0]).toBe("宛先: env-fn");
    expect(awsCalls()[0]).toContain("--function-name env-fn");
  });

  it.each([
    ["引数も環境変数もなし", [], {}],
    ["dry-run でも未指定は失敗", ["--dry-run"], {}],
    ["空文字(環境変数)", [], { FUNCTION_NAME: "" }],
    ["空文字(引数)", [""], {}],
    ["引数が多すぎる", ["a", "b"], {}],
  ] as [string, string[], Record<string, string>][])(
    "%s なら何も実行せず非0で終わる",
    (_name, args, env) => {
      const r = run(args, env);
      expect(r.status).not.toBe(0);
      expect(calls()).toEqual([]);
    },
  );

  it.each([
    ["セミコロン", "a;rm -rf x"],
    ["空白", "a b"],
    ["コマンド置換", "$(touch pwned)"],
    ["バッククォート", "`touch pwned`"],
    ["..", "../x"],
    ["スラッシュ", "a/b"],
    ["グロブ", "a*"],
    ["改行", "a\nb"],
    ["先頭がハイフン(オプションに見える)", "--delete"],
    ["65 文字", "a".repeat(65)],
  ])("関数名が不正(%s)なら実行前に拒否する", (_name, value) => {
    for (const args of [[value], ["--dry-run", value]]) {
      const r = run(args);
      expect(r.status).not.toBe(0);
      expect(calls()).toEqual([]);
    }
    expect(existsSync(join(root, "pwned"))).toBe(false);
  });

  it("64 文字ちょうどと、英数字・- ・_ は通す", () => {
    expect(run(["--dry-run", "a".repeat(64)]).status).toBe(0);
    expect(run(["--dry-run", "Fn_1-x"]).status).toBe(0);
  });

  it("実行前に宛先を表示する", () => {
    const r = run(["example-fn"]);
    expect(r.stdout.split("\n")[0]).toBe("宛先: example-fn");
  });

  it("ビルド後に成果物が無ければ aws を呼ばず非0で終わる", () => {
    const r = run(["example-fn"], { FAKE_NO_ARTIFACT: "1" });
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(["pnpm --filter @hanare/api build"]);
    expect(r.stderr).toContain("lambda.mjs がありません");
  });

  it("成果物が空ファイルでも aws を呼ばない", () => {
    const r = run(["example-fn"], { FAKE_EMPTY_ARTIFACT: "1" });
    expect(r.status).not.toBe(0);
    expect(calls()).toEqual(["pnpm --filter @hanare/api build"]);
    expect(r.stderr).toContain("lambda.mjs がありません");
  });

  it("build の前に古い成果物を消し、build が作らなければ古いものを上げない", () => {
    mkdirSync(join(root, "packages/api/dist"), { recursive: true });
    writeFileSync(join(root, "packages/api/dist/lambda.mjs"), "stale");
    const r = run(["example-fn"], { FAKE_NO_ARTIFACT: "1" });
    expect(r.status).not.toBe(0);
    expect(existsSync(join(root, "packages/api/dist/lambda.mjs"))).toBe(false);
    expect(calls()).toEqual(["pnpm --filter @hanare/api build"]);
  });

  it("--dry-run では古い成果物を消さない", () => {
    mkdirSync(join(root, "packages/api/dist"), { recursive: true });
    writeFileSync(join(root, "packages/api/dist/lambda.mjs"), "stale");
    run(["--dry-run", "example-fn"]);
    expect(existsSync(join(root, "packages/api/dist/lambda.mjs"))).toBe(true);
  });

  it("zip が作れなければ aws を呼ばない", () => {
    const r = run(["example-fn"], { FAKE_ZIP_EMPTY: "1" });
    expect(r.status).not.toBe(0);
    expect(awsCalls()).toEqual([]);
    expect(calls()).toHaveLength(2);
    expect(r.stderr).toContain("zip が作れていません");
  });

  it("zip コマンドが無ければ、何も呼ばず非0で終わる", () => {
    const bin = join(dir, "bin-no-zip");
    mkdirSync(bin);
    for (const t of ["dirname", "mktemp", "rm", "wc", "tr"]) {
      // zip 以外の道具だけ見せる
      for (const d of ["/usr/bin", "/bin"]) {
        if (existsSync(join(d, t))) {
          symlinkSync(join(d, t), join(bin, t));
          break;
        }
      }
    }
    symlinkSync(join(dir, "pnpm"), join(bin, "pnpm"));
    symlinkSync(join(dir, "aws"), join(bin, "aws"));
    const r = run(["example-fn"], {}, bin);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("zip");
    expect(calls()).toEqual([]);
  });

  it("zip が 40MB を超えたら警告するが続ける", () => {
    const r = run(["example-fn"], { FAKE_ZIP_MB: "41" });
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("警告");
    expect(awsCalls().length).toBe(3);
  });

  it("zip が 50MB を超えたら aws を呼ばず非0で終わる", () => {
    const r = run(["example-fn"], { FAKE_ZIP_MB: "51" });
    expect(r.status).not.toBe(0);
    expect(awsCalls()).toEqual([]);
  });

  it("小さい zip では警告しない", () => {
    expect(run(["example-fn"]).stderr).not.toContain("警告");
  });

  it("ハンドラが違えば非0で終わる", () => {
    const r = run(["example-fn"], {
      FAKE_CONFIG: "$LATEST\t2026-12-18\tindex.handler\tnodejs22.x\tSuccessful\tabc=",
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("lambda.handler");
  });

  it("更新が Successful でなければ非0で終わる", () => {
    const r = run(["example-fn"], {
      FAKE_CONFIG: "$LATEST\t2026-12-18\tlambda.handler\tnodejs22.x\tFailed\tabc=",
    });
    expect(r.status).not.toBe(0);
  });

  it("成果物の SHA-256(16進)とコミットを表示する", () => {
    const r = run(["example-fn"]);
    // 偽の pnpm が書く中身は "x\n"
    expect(r.stdout).toContain(
      "lambda.mjs の SHA-256(16進): 73cb3858a687a8494ca3323053016282f3dad39d42cf62ca4e79dda2aac7d9ac",
    );
    expect(r.stdout).toContain("デプロイするコミット: 不明");
    expect(r.stdout).toContain("CodeSha256(zip 全体。比較には使わない): abc=");
  });

  it("git があればコミットを、未コミットの変更があれば -dirty を付けて表示する", () => {
    const git = (...a: string[]) =>
      spawnSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], {
        encoding: "utf8",
      });
    git("init", "-q");
    writeFileSync(join(root, "tracked.txt"), "a");
    git("add", "tracked.txt");
    git("commit", "-q", "-m", "init");
    const short = git("rev-parse", "--short", "HEAD").stdout.trim();
    expect(run(["example-fn"]).stdout).toContain(`デプロイするコミット: ${short}\n`);
    writeFileSync(join(root, "tracked.txt"), "b");
    expect(run(["example-fn"]).stdout).toContain(`デプロイするコミット: ${short}-dirty\n`);
  });

  it("ハッシュの道具が無くても表示を省くだけで成功する", () => {
    const bin = join(dir, "bin-no-sha");
    mkdirSync(bin);
    for (const t of ["dirname", "mktemp", "rm", "wc", "tr", "cut", "git", "mkdir"]) {
      for (const d of ["/usr/bin", "/bin"]) {
        if (existsSync(join(d, t))) {
          symlinkSync(join(d, t), join(bin, t));
          break;
        }
      }
    }
    for (const t of ["pnpm", "aws", "zip"]) symlinkSync(join(dir, t), join(bin, t));
    const r = run(["example-fn"], {}, bin);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain("lambda.mjs の SHA-256");
  });

  it("標準出力・標準エラーに環境変数らしき値を出さない", () => {
    const r = run(["example-fn"], { FAKE_CONFIG: GOOD_CONFIG });
    expect(r.stdout + r.stderr).not.toContain("SECRETVALUE");
    expect(r.stdout + r.stderr).not.toContain("NAME_BLOCKLIST");
    expect(awsCalls()[0]).toContain("--query LastUpdateStatus");
  });

  it("一時ディレクトリは終了時に消える(zip のパスも TMPDIR 配下)", () => {
    const tmpRoot = join(dir, "tmpdir");
    mkdirSync(tmpRoot);
    run(["example-fn"], { TMPDIR: tmpRoot });
    const zipCall = calls().find((c) => c.startsWith("zip"));
    expect(zipCall).toContain(` ${tmpRoot}/`);
    const ls = spawnSync("ls", ["-A", tmpRoot], { encoding: "utf8" });
    expect(ls.stdout.trim()).toBe("");
  });

  it.each([
    ["zip 作成に失敗", { FAKE_ZIP_FAIL: "1" }],
    ["aws が失敗", { FAKE_AWS_FAIL: "1" }],
  ] as [string, Record<string, string>][])("%s しても一時ディレクトリは消える", (_n, env) => {
    const tmpRoot = join(dir, "tmpdir");
    mkdirSync(tmpRoot);
    const r = run(["example-fn"], { TMPDIR: tmpRoot, ...env });
    expect(r.status).not.toBe(0);
    expect(calls().some((c) => c.startsWith("zip"))).toBe(true);
    const ls = spawnSync("ls", ["-A", tmpRoot], { encoding: "utf8" });
    expect(ls.stdout.trim()).toBe("");
  });
});
