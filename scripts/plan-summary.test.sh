#!/usr/bin/env bash
# scripts/plan-summary.jq の検査。サンプルの JSON から、アドレスと動作だけが出て、値が出ないことを確かめる。
# 使い方: scripts/plan-summary.test.sh   (jq が要る)
set -euo pipefail
cd "$(dirname "$0")"

out="$(jq -r -f plan-summary.jq testdata/plan-sample.json)"

fail() { echo "NG: $1" >&2; echo "$out" >&2; exit 1; }

# 値は出ない
for v in SECRET-WORD-1 SECRET-WORD-2 someone@example.invalid; do
  if printf '%s' "$out" | grep -qF "$v"; then fail "値が出ている: $v"; fi
done
# 件数と一覧が出る(no-op と read は数えない)
printf '%s' "$out" | grep -qxF -- '件数: 作成 1 / 更新 1 / 削除 1 / 置き換え 1' || fail "件数が違う"
printf '%s' "$out" | grep -qxF -- '- `module.ci.aws_iam_role.plan`: 作成' || fail "作成が出ていない"
printf '%s' "$out" | grep -qxF -- '- `module.frontend.aws_cloudfront_distribution.site`: 置き換え' || fail "置き換えが出ていない"
if printf '%s' "$out" | grep -q 'aws_s3_bucket.site'; then fail "no-op が出ている"; fi
# 変更なし
[ "$(echo '{"resource_changes":[]}' | jq -r -f plan-summary.jq)" = "変更なし" ] || fail "変更なしが出ない"
echo "OK"
