output "function_name" {
  value = aws_lambda_function.api.function_name
}

output "function_arn" {
  value = aws_lambda_function.api.arn
}

# 関数URL のホスト名(CloudFront のオリジンに渡す)。https:// と末尾の / を除く。
output "function_url_domain" {
  value = trimsuffix(trimprefix(aws_lambda_function_url.api.function_url, "https://"), "/")
}

output "function_url" {
  description = "直接叩くと 403 になることの確認(AC-4)に使う"
  value       = aws_lambda_function_url.api.function_url
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.api.name
}

output "exec_role_arn" {
  description = "Lambda の実行ロール。CI の plan ロールが読む(読み取りのみ)"
  value       = aws_iam_role.api.arn
}
