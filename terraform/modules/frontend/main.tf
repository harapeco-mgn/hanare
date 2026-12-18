terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# --- 画面を置く非公開バケット ---
resource "aws_s3_bucket" "site" {
  bucket = var.bucket_name
  tags   = var.tags
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "site" {
  bucket = aws_s3_bucket.site.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
  }
}

# --- CloudFront から読むための OAC ---
resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "${var.bucket_name}-oac"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# AWS マネージドのキャッシュポリシー(CachingOptimized)
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

# --- API 用(enable_api のときだけ) ---

# AWS マネージドの「キャッシュしない」ポリシー(CachingDisabled)
data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

# Host 以外のヘッダ・全クッキー・クエリ文字列をオリジンへ渡す(AllViewerExceptHostHeader)。
# Host を渡さないのは、関数URL が自分のホスト名を要求するため。
# ビューアが付けた x-amz-content-sha256 ヘッダは、そのままオリジンへ渡るだけ(CloudFront は計算しない)。
# 付けるのは画面側(#40・#41)の責務。付け忘れると、本文つきの POST/PUT/PATCH は 403 になる。
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# 関数URL 向けの OAC(lambda タイプ)
resource "aws_cloudfront_origin_access_control" "api" {
  count                             = var.enable_api ? 1 : 0
  name                              = "${var.bucket_name}-api-oac"
  origin_access_control_origin_type = "lambda"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# /api/rankings 用: オリジンの Cache-Control(max-age=30)を尊重する。
# クエリ文字列・Cookie・ヘッダはキャッシュキーに入れない(読み取り容量を守るため、キーを増やさせない)。
# オリジンリクエストポリシーを付けないので、これらはオリジンにも渡らない。
resource "aws_cloudfront_cache_policy" "api_rankings" {
  count       = var.enable_api ? 1 : 0
  name        = "${var.bucket_name}-api-rankings"
  min_ttl     = 0
  default_ttl = 30
  max_ttl     = 30

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  default_root_object = "index.html"
  comment             = "hanare web"
  tags                = var.tags

  # 今回はプランなし(従量課金)。Free プランへの申し込みは別 ISSUE で扱う。
  # 引数名などは未確認のため、ここには書かない(docs/deploy.md「未確認の点」)。

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  # API(Lambda 関数URL)。関数URL は AWS_IAM で、この OAC の署名つきの呼び出しだけを通す。
  dynamic "origin" {
    for_each = var.enable_api ? [1] : []
    content {
      origin_id                = "api"
      domain_name              = var.api_origin_domain
      origin_access_control_id = aws_cloudfront_origin_access_control.api[0].id
      # Lambda のタイムアウト(30 秒)より少し長く待つ
      custom_origin_config {
        http_port                = 80
        https_port               = 443
        origin_protocol_policy   = "https-only"
        origin_ssl_protocols     = ["TLSv1.2"]
        origin_read_timeout      = 40
        origin_keepalive_timeout = 5
      }
    }
  }

  # /api/rankings だけ 30 秒キャッシュする(Cookie は転送しない。順序は /api/* より先)。
  # アプリの経路は /api を付けない(/rankings)。/api の接頭辞は Lambda 側(packages/api/src/lambda.ts)で外す。
  dynamic "ordered_cache_behavior" {
    for_each = var.enable_api ? [1] : []
    content {
      path_pattern           = "/api/rankings"
      target_origin_id       = "api"
      viewer_protocol_policy = "https-only"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      compress               = true
      cache_policy_id        = aws_cloudfront_cache_policy.api_rankings[0].id
    }
  }

  # それ以外の /api/*: キャッシュしない。Cookie とヘッダ(Host を除く)をオリジンへ渡す。
  # 退会は DELETE なので、書き込み系のメソッドをすべて許可する。
  # Set-Cookie は、キャッシュしないので既定でそのままビューアへ返る。
  dynamic "ordered_cache_behavior" {
    for_each = var.enable_api ? [1] : []
    content {
      path_pattern             = "/api/*"
      target_origin_id         = "api"
      viewer_protocol_policy   = "https-only"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      compress                 = true
      cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
      origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    }
  }

  default_cache_behavior {
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = data.aws_cloudfront_cache_policy.caching_optimized.id
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}

# --- この配信からだけ読めるようにする ---
data "aws_iam_policy_document" "site" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.site.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket     = aws_s3_bucket.site.id
  policy     = data.aws_iam_policy_document.site.json
  depends_on = [aws_s3_bucket_public_access_block.site]
}
