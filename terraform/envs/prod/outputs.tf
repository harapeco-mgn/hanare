output "bucket_name" {
  value = module.frontend.bucket_name
}

output "distribution_id" {
  value = module.frontend.distribution_id
}

output "domain_name" {
  value = module.frontend.domain_name
}

output "api_function_name" {
  description = "scripts/deploy-api.sh が更新する関数"
  value       = module.api.function_name
}

output "api_function_url" {
  description = "直接叩くと 403 になる(AC-4 の確認用)"
  value       = module.api.function_url
}

output "api_log_group_name" {
  value = module.api.log_group_name
}

output "dynamodb_total_capacity" {
  description = "合計が RCU 25 / WCU 25 以下であること(plan で確認)"
  value       = module.database.total_capacity
}
