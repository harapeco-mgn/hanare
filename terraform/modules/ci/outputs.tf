# ARN は秘密ではない。GitHub のリポジトリ変数(vars)に登録する(docs/deploy.md)。
output "plan_role_arn" {
  value = aws_iam_role.plan.arn
}

output "deploy_api_role_arn" {
  value = aws_iam_role.deploy_api.arn
}

output "deploy_web_role_arn" {
  value = aws_iam_role.deploy_web.arn
}

output "oidc_provider_arn" {
  value = local.provider_arn
}
