variable "bucket_name" {
  type        = string
  description = "画面を置く S3 バケットの名前(全世界で一意)"
}

variable "aws_region" {
  type        = string
  description = "リージョン"
}

variable "tags" {
  type    = map(string)
  default = { app = "hanare" }
}

variable "enable_api" {
  type        = bool
  default     = true
  description = "/api/* を API へ流す"
}

variable "table_deletion_protection" {
  type    = bool
  default = true
}

variable "session_key_param_name" {
  type        = string
  default     = "/hanare/prod/session-key"
  description = "署名鍵の SSM パラメータ名。値は人が登録する"
}

variable "name_blocklist" {
  type        = string
  default     = ""
  sensitive   = true
  description = "表示名に使えない言葉(カンマ区切り)。リポジトリに置かず、terraform.tfvars(gitignore 済み)か TF_VAR_name_blocklist で渡す"
}

variable "reserved_concurrency" {
  type        = number
  default     = 5
  description = "Lambda の予約同時実行数。0 以下で予約しない。アカウントの上限が小さいと apply が失敗する(docs/deploy.md)"
}

variable "budget_notification_email" {
  type        = string
  default     = ""
  description = "Budgets の通知先。空なら Budgets を作らない(コンソールで作った場合など)"
}

variable "budget_limit_usd" {
  type    = number
  default = 5
}

# --- 自動デプロイ(GitHub Actions + OIDC。ISSUE #52) ---
variable "github_repository" {
  type        = string
  description = "信頼する GitHub リポジトリ(owner/repo)。terraform.tfvars で渡す"
}

variable "deploy_environment" {
  type        = string
  default     = "production"
  description = "デプロイ用ロールを引き受けられる GitHub の Environment 名"
}

variable "tfstate_bucket_name" {
  type        = string
  description = "tfstate 用バケット名(init の -backend-config bucket= と同じ値)。plan ロールが state を読む"
}

variable "existing_oidc_provider_arn" {
  type        = string
  default     = ""
  description = "アカウントに GitHub の OIDC プロバイダーが既にあるときの ARN。空なら作る"
}
