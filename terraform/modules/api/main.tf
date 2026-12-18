terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.0"
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  # 署名鍵のパラメータ ARN。名前は先頭が / (variables.tf で検査)
  session_key_param_arn = "arn:aws:ssm:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:parameter${var.session_key_param_name}"

  # テーブルと GSI。Lambda が使う操作だけを許す(下の policy)。
  dynamodb_resources = concat(
    values(var.table_arns),
    [var.ranking_index_arn],
  )
}

# --- ログ(保存 7 日) ---
resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${var.function_name}"
  retention_in_days = 7
  tags              = var.tags
}

# --- 実行ロール(最小権限) ---
data "aws_iam_policy_document" "assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name               = "${var.function_name}-role"
  assume_role_policy = data.aws_iam_policy_document.assume.json
  tags               = var.tags
}

data "aws_iam_policy_document" "api" {
  # packages/api/src/db が使うコマンド: Get / Put / Update / Delete / Query / BatchGet / BatchWrite。
  # Scan と、テーブルの作成・削除などの管理操作は許さない。
  statement {
    sid = "DynamoDb"
    actions = [
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
    ]
    resources = local.dynamodb_resources
  }

  # 署名鍵(SecureString)の取得。このパラメータだけ。
  # 暗号化に AWS 管理キー(alias/aws/ssm)を使うなら、KMS の許可は IAM に要らない
  # (そのキーのポリシーが、SSM 経由の復号をアカウント内の主体に許している)。
  # 自分で作ったキーで暗号化したときは、そのキーへの kms:Decrypt を足す。
  statement {
    sid       = "SigningKey"
    actions   = ["ssm:GetParameter"]
    resources = [local.session_key_param_arn]
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "${var.function_name}-policy"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

# --- 関数の枠 ---
# コードは Terraform では上げない(決定 #28)。最初は何もしない入れ物を置き、
# 以後のコードの更新はアプリのデプロイ(scripts/deploy-api.sh、別 ISSUE)で行う。
data "archive_file" "placeholder" {
  type        = "zip"
  output_path = "${path.root}/.terraform/hanare-api-placeholder.zip" # .terraform/ は gitignore 済み

  source {
    filename = "lambda.mjs"
    content  = <<-JS
      export const handler = async () => ({
        statusCode: 503,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
        body: JSON.stringify({ error: "not_deployed" }),
      });
    JS
  }
}

resource "aws_lambda_function" "api" {
  function_name = var.function_name
  role          = aws_iam_role.api.arn
  runtime       = "nodejs22.x"
  architectures = ["arm64"]
  handler       = "lambda.handler" # dist/lambda.mjs の export handler

  # scrypt(約 32MiB)を 2 本並列で走らせるため、128MB の既定では足りない。
  memory_size = var.memory_size
  # 退会(DELETE /me)が最悪で約 10 秒強、記録の再生(最大 2000 手)も重い。
  timeout = var.timeout_seconds

  # 同時実行の上限(決定 #27)。0 以下なら予約しない(-1 = 予約なし)。
  reserved_concurrent_executions = var.reserved_concurrency > 0 ? var.reserved_concurrency : -1

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256

  environment {
    variables = {
      SESSION_KEY_PARAM = var.session_key_param_name
      # 語はリポジトリに置かない。人が tfvars か環境変数で渡す。空だと起動時に警告ログが出る。
      NAME_BLOCKLIST = var.name_blocklist
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  tags = var.tags

  lifecycle {
    # コードはアプリのデプロイが上げる。Terraform は差分として見ない。
    ignore_changes = [filename, source_code_hash]
  }

  depends_on = [aws_iam_role_policy.api, aws_cloudwatch_log_group.api]
}

# --- 関数URL(CloudFront の OAC からだけ呼べる) ---
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "AWS_IAM"
}

# CloudFront(この配信)からの呼び出しだけを許す。ほかの主体には許可を足さないので、直接叩くと 403。
resource "aws_lambda_permission" "cloudfront_invoke_url" {
  statement_id           = "AllowCloudFrontInvokeFunctionUrl"
  action                 = "lambda:InvokeFunctionUrl"
  function_name          = aws_lambda_function.api.function_name
  principal              = "cloudfront.amazonaws.com"
  source_arn             = var.distribution_arn
  function_url_auth_type = "AWS_IAM"
}

# 2025 年 10 月以降に作る関数URL は、lambda:InvokeFunction も要る(関数URL 経由の呼び出しに限る)。
resource "aws_lambda_permission" "cloudfront_invoke" {
  statement_id             = "AllowCloudFrontInvokeFunction"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.api.function_name
  principal                = "cloudfront.amazonaws.com"
  source_arn               = var.distribution_arn
  invoked_via_function_url = true
}
