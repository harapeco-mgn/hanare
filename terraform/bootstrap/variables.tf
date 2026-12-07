variable "bucket_name" {
  type        = string
  description = "tfstate を置く S3 バケットの名前(全世界で一意)"
}

variable "aws_region" {
  type        = string
  description = "リージョン"
}
