variable "bucket_name" {
  type        = string
  description = "画面を置く S3 バケットの名前(全世界で一意)"
}

variable "aws_region" {
  type        = string
  description = "S3 バケットのリージョン(オリジンのドメイン名の組み立てに使う)"
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "全リソースに付けるタグ"
}
