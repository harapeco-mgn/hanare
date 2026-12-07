#!/bin/sh
# 画面(packages/web)をビルドして S3 に上げ、CloudFront のキャッシュを消す。
#   scripts/deploy-web.sh [--dry-run] [<バケット名> <配信ID>]
#   BUCKET=... DIST_ID=... scripts/deploy-web.sh [--dry-run]
# 引数があれば環境変数より優先する。未設定なら何も実行せず非0で終了する。
# --dry-run は実行するコマンドを表示するだけで、pnpm も aws も呼ばない。
# --delete を使うので、先に --dry-run で宛先を確かめること。
set -eu

dry_run=0
if [ "${1:-}" = "--dry-run" ]; then
  dry_run=1
  shift
fi

bucket="${1:-${BUCKET:-}}"
dist_id="${2:-${DIST_ID:-}}"

if [ -z "$bucket" ] || [ -z "$dist_id" ]; then
  echo "使い方: scripts/deploy-web.sh [--dry-run] <バケット名> <配信ID>(または BUCKET と DIST_ID を設定)" >&2
  exit 1
fi

case "$bucket" in
  *[!a-z0-9.-]*)
    echo "バケット名に使えない文字があります" >&2
    exit 1
    ;;
esac
case "$dist_id" in
  *[!A-Za-z0-9]*)
    echo "配信 ID に使えない文字があります" >&2
    exit 1
    ;;
esac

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

run pnpm --filter @hanare/web build
run aws s3 sync packages/web/dist "s3://$bucket" --delete
run aws cloudfront create-invalidation --distribution-id "$dist_id" --paths "/*"
