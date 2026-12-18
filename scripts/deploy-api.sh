#!/bin/sh
# API(packages/api)をビルドして Lambda 関数のコードを更新し、反映を確かめる。
#   scripts/deploy-api.sh [--dry-run] <関数名>
#   FUNCTION_NAME=... scripts/deploy-api.sh [--dry-run]
# 関数名は Terraform の出力 api_function_name(既定 hanare-api)。安全のため既定値は持たず、未指定なら何も実行せず非0で終わる。
# 引数があれば環境変数より優先する。関数名は [A-Za-z0-9_-] だけ、長さ 1〜64、先頭は - 以外。
# --dry-run は実行するコマンドを表示するだけで、pnpm も aws も zip も呼ばない。
# 実行の前に、必ず「宛先: <関数名>」を表示する(環境変数の残りに気づくため)。確認は聞かない。
#
# 処理: build(esbuild)→ 成果物の確認 → zip(lambda.mjs 1 ファイルだけ)→ update-function-code → wait function-updated
#       → get-function-configuration で版・最終更新・ハンドラ・ランタイムを表示して確かめる。
# --publish は付けない: 関数URL は $LATEST を指す構成で、版を発行しても向き先は変わらないため。
#   戻すときは前の成果物でこのスクリプトを再実行する(docs/deploy.md)。
# 環境変数(NAME_BLOCKLIST、SESSION_KEY_PARAM など)は Terraform の管轄。ここでは読まず、書かず、表示もしない
#   (update-function-code の応答には環境変数が含まれるので、--query で必要な項目だけ取る)。
# 同じ成果物かどうかは lambda.mjs 自体の SHA-256 とコミットで見る。Lambda の CodeSha256 は zip 全体のハッシュで、
#   zip にファイル更新時刻が入るため、内容が同じでも build し直すと変わる(比較には使わない)。
# 破壊的な操作(関数の削除、設定の更新)は含めない。
set -eu
LC_ALL=C
export LC_ALL

MAX_ZIP_BYTES=52428800  # Lambda の zip 直接アップロードの上限(50MB)
WARN_ZIP_BYTES=41943040 # 40MB を超えたら警告
ARTIFACT=packages/api/dist/lambda.mjs
EXPECTED_HANDLER=lambda.handler

dry_run=0
if [ "${1:-}" = "--dry-run" ]; then
  dry_run=1
  shift
fi

if [ "$#" -gt 1 ]; then
  echo "引数が多すぎます" >&2
  echo "使い方: scripts/deploy-api.sh [--dry-run] <関数名>(または FUNCTION_NAME を設定)" >&2
  exit 1
fi

name="${1:-${FUNCTION_NAME:-}}"

if [ -z "$name" ]; then
  echo "使い方: scripts/deploy-api.sh [--dry-run] <関数名>(または FUNCTION_NAME を設定)" >&2
  exit 1
fi

case "$name" in
  -*)
    echo "関数名は - で始められません(オプションは --dry-run だけです)" >&2
    exit 1
    ;;
  *[!A-Za-z0-9_-]*)
    echo "関数名に使えない文字があります" >&2
    exit 1
    ;;
esac
if [ "${#name}" -gt 64 ]; then
  echo "関数名が長すぎます(64 文字まで)" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

# 表示用。glob になりうる引数は引用符で囲み、貼り付けても安全にする
show() {
  printf '+'
  for a in "$@"; do
    case "$a" in
      *[!A-Za-z0-9._:/=@%+,-]*) printf " '%s'" "$a" ;;
      *) printf ' %s' "$a" ;;
    esac
  done
  printf '\n'
}

run() {
  show "$@"
  if [ "$dry_run" -eq 0 ]; then
    "$@"
  fi
}

echo "宛先: $name"

if [ "$dry_run" -eq 0 ]; then
  if ! command -v zip >/dev/null 2>&1; then
    echo "zip コマンドがありません。インストールしてください(aws は呼んでいません)" >&2
    exit 1
  fi
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/hanare-api-deploy.XXXXXX")"
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM HUP
else
  tmp=/tmp/hanare-api-deploy.XXXXXX
fi
zipfile="$tmp/function.zip"

# build が失敗・未生成のときに、前回の成果物を上げてしまわないよう、成果物 1 ファイルだけ先に消す
if [ "$dry_run" -eq 0 ]; then
  rm -f "$ARTIFACT"
fi
run pnpm --filter @hanare/api build
if [ "$dry_run" -eq 0 ] && [ ! -s "$ARTIFACT" ]; then
  echo "$ARTIFACT がありません。ビルドを確かめてください(aws は呼んでいません)" >&2
  exit 1
fi

if [ "$dry_run" -eq 0 ]; then
  # 成果物そのもののハッシュ(16 進)。道具が無ければ表示を省くだけ
  artifact_sha=""
  if command -v shasum >/dev/null 2>&1; then
    artifact_sha="$(shasum -a 256 "$ARTIFACT" 2>/dev/null | cut -d ' ' -f 1)" || artifact_sha=""
  elif command -v sha256sum >/dev/null 2>&1; then
    artifact_sha="$(sha256sum "$ARTIFACT" 2>/dev/null | cut -d ' ' -f 1)" || artifact_sha=""
  fi
  commit="$(git rev-parse --short HEAD 2>/dev/null)" || commit=""
  if [ -z "$commit" ]; then
    commit="不明"
  elif [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
    commit="$commit-dirty"
  fi
  if [ -n "$artifact_sha" ]; then
    echo "lambda.mjs の SHA-256(16進): $artifact_sha"
  fi
  echo "デプロイするコミット: $commit"
fi

run zip -q -j "$zipfile" "$ARTIFACT"
if [ "$dry_run" -eq 0 ]; then
  if [ ! -s "$zipfile" ]; then
    echo "zip が作れていません(aws は呼んでいません)" >&2
    exit 1
  fi
  size="$(wc -c <"$zipfile" | tr -d ' ')"
  echo "zip のサイズ: $size バイト"
  if [ "$size" -gt "$MAX_ZIP_BYTES" ]; then
    echo "zip が 50MB を超えています。直接アップロードできません(aws は呼んでいません)" >&2
    exit 1
  fi
  if [ "$size" -gt "$WARN_ZIP_BYTES" ]; then
    echo "警告: zip が 40MB を超えました。50MB の上限に近づいています" >&2
  fi
fi

run aws lambda update-function-code --function-name "$name" --zip-file "fileb://$zipfile" \
  --no-cli-pager --query LastUpdateStatus --output text
run aws lambda wait function-updated --function-name "$name" --no-cli-pager

fields='[Version,LastModified,Handler,Runtime,LastUpdateStatus,CodeSha256]'
if [ "$dry_run" -eq 1 ]; then
  show aws lambda get-function-configuration --function-name "$name" --no-cli-pager --query "$fields" --output text
  exit 0
fi

show aws lambda get-function-configuration --function-name "$name" --no-cli-pager --query "$fields" --output text
config="$(aws lambda get-function-configuration --function-name "$name" --no-cli-pager --query "$fields" --output text)"
tab="$(printf '\t')"
IFS="$tab" read -r version modified handler runtime status sha <<EOT
$config
EOT
echo "版: $version"
echo "最終更新: $modified"
echo "ハンドラ: $handler"
echo "ランタイム: $runtime"
echo "更新の状態: $status"
echo "CodeSha256(zip 全体。比較には使わない): $sha"
if [ "$handler" != "$EXPECTED_HANDLER" ]; then
  echo "ハンドラが $EXPECTED_HANDLER ではありません。Terraform の設定を確かめてください" >&2
  exit 1
fi
if [ "$status" != "Successful" ]; then
  echo "更新が成功していません(状態: $status)" >&2
  exit 1
fi
