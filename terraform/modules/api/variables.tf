variable "function_name" {
  type    = string
  default = "hanare-api"
}

variable "table_arns" {
  type        = map(string)
  description = "DynamoDB テーブルの ARN(sessions / scores / users)"
}

variable "ranking_index_arn" {
  type        = string
  description = "scores のランキング GSI の ARN"
}

variable "distribution_arn" {
  type        = string
  description = "関数URL を呼べる CloudFront 配信の ARN"
}

variable "session_key_param_name" {
  type        = string
  default     = "/hanare/prod/session-key"
  description = "署名鍵を置く SSM パラメータ(標準・SecureString)の名前。値は人が登録する(Terraform の state に載せない)"

  validation {
    condition     = startswith(var.session_key_param_name, "/")
    error_message = "パラメータ名は / で始めてください。"
  }
}

variable "name_blocklist" {
  type        = string
  default     = ""
  sensitive   = true
  description = "表示名として使えない言葉(カンマ区切り)。語はリポジトリに置かず、tfvars か TF_VAR_name_blocklist で人が渡す。空だと何も弾かず、起動時に警告が出る"
}

variable "memory_size" {
  type        = number
  default     = 512
  description = "メモリ(MB)。scrypt が約 32MiB を 2 本並列で走るため 512 以上"

  validation {
    condition     = var.memory_size >= 512
    error_message = "メモリは 512MB 以上にしてください。"
  }
}

variable "timeout_seconds" {
  type    = number
  default = 30
}

variable "reserved_concurrency" {
  type        = number
  default     = 5
  description = "予約同時実行数(決定 #27)。0 以下なら「予約しない(無効化)」。注意: AWS 上の予約 0 は関数の全停止だが、この変数の 0 は予約を設定しないだけで、関数は止まらない。AWS アカウントの上限が小さい(新しいアカウントは 10 のことがある)と、予約できるのは「上限 - 未予約の最低 10」までで、apply が失敗する。apply 前に docs/deploy.md の手順で確かめる"
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "全リソースに付けるタグ"
}
