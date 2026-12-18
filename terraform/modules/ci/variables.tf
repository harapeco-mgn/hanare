variable "github_repository" {
  type        = string
  description = "信頼する GitHub リポジトリ(owner/repo)。tfvars で渡す。data ソースで取らず、明示した値だけを信頼する"

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "owner/repo の形で指定してください(ワイルドカードは使えません)。"
  }
}

variable "deploy_environment" {
  type        = string
  default     = "production"
  description = "デプロイ用ロールを引き受けられる GitHub の Environment 名。ワークフローの environment: と揃える"

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+$", var.deploy_environment))
    error_message = "Environment 名に使えない文字があります。"
  }
}

variable "existing_oidc_provider_arn" {
  type        = string
  default     = ""
  description = "アカウントに token.actions.githubusercontent.com の OIDC プロバイダーが既にあるときは、その ARN。空なら作る(同じ URL のプロバイダーは 1 アカウントに 1 つしか作れない)"
}

variable "name_prefix" {
  type        = string
  default     = "hanare-ci"
  description = "ロール名の接頭辞。plan ロールの読み取り範囲(role/<接頭辞>-*)にも使う"
}

variable "tfstate_bucket_name" {
  type        = string
  description = "tfstate 用バケット名(terraform/bootstrap で作ったもの)。plan ロールが state を読む"
}

variable "tfstate_key" {
  type        = string
  default     = "prod/terraform.tfstate"
  description = "state のキー。envs/prod の backend の key と揃える"
}

variable "function_arn" {
  type        = string
  description = "API の Lambda 関数の ARN。デプロイ用ロールのコード更新を、この 1 つに限る"
}

variable "function_exec_role_arn" {
  type        = string
  description = "Lambda の実行ロールの ARN。plan ロールが読む"
}

variable "site_bucket_arn" {
  type        = string
  description = "画面用 S3 バケットの ARN。画面のデプロイ用ロールの書き込みを、このバケットに限る"
}

variable "distribution_arn" {
  type        = string
  description = "CloudFront 配信の ARN。キャッシュ削除を、この配信に限る"
}

variable "table_arns" {
  type        = map(string)
  description = "DynamoDB テーブルの ARN。plan ロールが Describe する"
}

variable "tags" {
  type    = map(string)
  default = {}
}
