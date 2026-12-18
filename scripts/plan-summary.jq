# terraform show -json の出力から、PR のコメントに載せる「変更の概要」だけを作る(jq -r で使う)。
# 載せるのは、リソースのアドレス(種類.名前)と、動作(作成・更新・削除・置き換え)だけ。
# 値(before / after / 変数 / 出力 / 設定)には一切触れない。ここから値を出さないことが、この式の約束。
# 検査: scripts/plan-summary.test.sh
def action:
  .change.actions
  | if . == ["create"] then "作成"
    elif . == ["update"] then "更新"
    elif . == ["delete"] then "削除"
    elif (. == ["delete","create"] or . == ["create","delete"]) then "置き換え"
    else empty end;

[ (.resource_changes // [])[] | {address: .address, action: action} ] as $rows
| (["作成","更新","削除","置き換え"]
   | map(. as $a | "\($a) \([$rows[] | select(.action == $a)] | length)")
   | join(" / ")) as $counts
| if ($rows | length) == 0 then "変更なし"
  else
    "件数: \($counts)",
    "",
    ($rows[] | "- `\(.address)`: \(.action)")
  end
