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
