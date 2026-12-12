#!/bin/sh
# 画面(packages/web)をビルドして S3 に上げ、CloudFront のキャッシュを消す。
#   scripts/deploy-web.sh [--dry-run] [<バケット名> <配信ID> [<サイトURL>]]
#   BUCKET=... DIST_ID=... [SITE_URL=...] scripts/deploy-web.sh [--dry-run]
# 引数があれば環境変数より優先する。未設定なら何も実行せず非0で終了する。
# --dry-run は実行するコマンドを表示するだけで、pnpm も aws も呼ばない(ビルドしないので dist の確認も飛ばす)。
# サイトURL(https://<ドメイン>)は共有カード(OGP)の絶対 URL 用。ビルドに VITE_SITE_URL として渡す。
#   未指定なら警告を出して続ける(og:url・og:image が入らない)。指定がなければ、シェルに残った VITE_SITE_URL も渡さない。
#   検査は https:// で始まり、ホスト部が英数字と . - だけで、パスなし(末尾 / は可)。
# 実行の前に、必ず「宛先: <バケット名> / <配信ID>」と「サイトURL: <URL または なし>」を表示する(環境変数の残りに気づくため)。確認は聞かない。
# ビルド後に packages/web/dist/index.html が無ければ、aws を呼ばず非0で終わる(--delete で全消しを防ぐ)。
# --delete を使うので、先に --dry-run で宛先を確かめること。
set -eu

dry_run=0
if [ "${1:-}" = "--dry-run" ]; then
  dry_run=1
  shift
fi

bucket="${1:-${BUCKET:-}}"
dist_id="${2:-${DIST_ID:-}}"
site_url="${3:-${SITE_URL:-}}"

if [ -z "$bucket" ] || [ -z "$dist_id" ]; then
  echo "使い方: scripts/deploy-web.sh [--dry-run] <バケット名> <配信ID> [<サイトURL>](または BUCKET と DIST_ID を設定)" >&2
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
if [ -n "$site_url" ]; then
  host="${site_url#https://}"
  host="${host%/}"
  case "$site_url" in
    https://*) ;;
    *)
      echo "サイトURL は https:// で始まる必要があります" >&2
      exit 1
      ;;
  esac
  case "$host" in
    "" | *[!A-Za-z0-9.-]*)
      echo "サイトURL のホスト部に使えない文字があります(パスは付けられません)" >&2
      exit 1
      ;;
  esac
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

echo "宛先: $bucket / $dist_id"
if [ -n "$site_url" ]; then
  echo "サイトURL: $site_url"
  export VITE_SITE_URL="$site_url"
else
  echo "サイトURL: なし"
  echo "警告: サイトURL が未指定です。共有カードの og:url・og:image は入りません" >&2
  unset VITE_SITE_URL
fi

run pnpm --filter @hanare/web build
if [ "$dry_run" -eq 0 ] && [ ! -f packages/web/dist/index.html ]; then
  echo "packages/web/dist/index.html がありません。ビルドを確かめてください(aws は呼んでいません)" >&2
  exit 1
fi
run aws s3 sync packages/web/dist "s3://$bucket" --delete
run aws cloudfront create-invalidation --distribution-id "$dist_id" --paths "/*"
