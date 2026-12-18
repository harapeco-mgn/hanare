variable "bucket_name" {
  type        = string
  description = "画面を置く S3 バケットの名前(全世界で一意)"
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "全リソースに付けるタグ"
}

variable "enable_api" {
  type        = bool
  default     = false
  description = "/api/* を関数URL のオリジンへ流すか。api_origin_domain は apply 後にしか決まらないので、有無はこの変数で決める"
}

variable "api_origin_domain" {
  type        = string
  default     = ""
  description = "関数URL のホスト名(https:// なし)。enable_api が true のとき必須"

  validation {
    condition     = !var.enable_api || var.api_origin_domain != ""
    error_message = "enable_api が true のときは api_origin_domain が要ります。"
  }
}
