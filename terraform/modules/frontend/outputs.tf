output "bucket_name" {
  value = aws_s3_bucket.site.bucket
}

output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}

output "domain_name" {
  value = aws_cloudfront_distribution.site.domain_name
}

output "distribution_arn" {
  value = aws_cloudfront_distribution.site.arn
}

output "bucket_arn" {
  description = "画面用バケットの ARN。CI のデプロイ・plan のロールが使う"
  value       = aws_s3_bucket.site.arn
}
