output "table_arns" {
  description = "Lambda の IAM が使う。テーブルと GSI の ARN"
  value = {
    sessions = aws_dynamodb_table.sessions.arn
    scores   = aws_dynamodb_table.scores.arn
    users    = aws_dynamodb_table.users.arn
  }
}

output "table_names" {
  value = {
    sessions = aws_dynamodb_table.sessions.name
    scores   = aws_dynamodb_table.scores.name
    users    = aws_dynamodb_table.users.name
  }
}

output "ranking_index_arn" {
  value = "${aws_dynamodb_table.scores.arn}/index/ranking"
}

output "total_capacity" {
  description = "plan で確認する合計(25 以下)"
  value = {
    rcu = (
      var.capacity.sessions.rcu + var.capacity.scores.rcu +
      var.capacity.scores_ranking_index.rcu + var.capacity.users.rcu
    )
    wcu = (
      var.capacity.sessions.wcu + var.capacity.scores.wcu +
      var.capacity.scores_ranking_index.wcu + var.capacity.users.wcu
    )
  }
}
