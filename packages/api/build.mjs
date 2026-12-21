// Lambda に上げる 1 ファイル(dist/lambda.mjs)を作る。
// ESM の 1 ファイルにまとめると、依存(AWS SDK など)の中の CJS の `require("node:https")` を esbuild が
// 「動的 require」に置き換え、起動時に落ちる。banner で本物の require を用意して防ぐ。
// banner に引用符と `;` があり、package.json のスクリプトに書くとシェルで壊れやすいので、ここで API を呼ぶ。
import { join } from "node:path";
import { build } from "esbuild";

// 出力先は環境変数 OUT_DIR で変えられる(テストが dist/ を奪い合わないように)。未指定なら dist/。
const outDir = process.env.OUT_DIR ?? "dist";

await build({
  entryPoints: ["src/lambda.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  outfile: join(outDir, "lambda.mjs"),
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
