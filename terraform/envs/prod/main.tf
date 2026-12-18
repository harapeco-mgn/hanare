terraform {
  # use_lockfile(S3 のロック機能)が使える版。使える版は人が確認する。
  required_version = ">= 1.11"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # 実際の値は `terraform init -backend-config=...` で渡す(実バケット名をリポジトリに置かない)。
  #   terraform init -backend-config="bucket=<tfstate 用バケット名>" -backend-config="region=<リージョン>"
  backend "s3" {
    key          = "prod/terraform.tfstate"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.aws_region
}

module "frontend" {
  source      = "../../modules/frontend"
  bucket_name = var.bucket_name
  tags        = var.tags

  # /api/* を関数URL へ流す。関数URL のホスト名は apply 後に決まるので、有無は変数で持つ。
  enable_api        = var.enable_api
  api_origin_domain = module.api.function_url_domain
}

module "database" {
  source              = "../../modules/database"
  deletion_protection = var.table_deletion_protection
  tags                = var.tags
}

# 画面の配信(frontend)と API(api)は、互いの出力を使う(配信の ARN → 関数URL の許可、
# 関数URL のホスト名 → 配信のオリジン)。リソース単位では循環しない。
module "api" {
  source = "../../modules/api"

  table_arns        = module.database.table_arns
  ranking_index_arn = module.database.ranking_index_arn
  distribution_arn  = module.frontend.distribution_arn

  session_key_param_name = var.session_key_param_name
  name_blocklist         = var.name_blocklist
  reserved_concurrency   = var.reserved_concurrency
  tags                   = var.tags
}

# --- 請求の見張り(任意)。メールアドレスを渡したときだけ作る ---
# AWS Budgets は、最初の 2 つまで無料(アクションなし)。コンソールで先に作った人は、渡さない。
resource "aws_budgets_budget" "monthly" {
  count        = var.budget_notification_email != "" ? 1 : 0
  name         = "hanare-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.budget_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # 実績が予算の 80%、予測が 100% に届いたら知らせる
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_notification_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_notification_email]
  }
}

# --- GitHub Actions の OIDC ロール(ISSUE #52)。固定費なし ---
# ワークフローは .github/workflows/(terraform-plan.yml、deploy-api.yml、deploy-web.yml)。
# ロールの作成・変更は人が terraform apply で行う(CI に apply させない)。
module "ci" {
  source = "../../modules/ci"

  github_repository          = var.github_repository
  deploy_environment         = var.deploy_environment
  existing_oidc_provider_arn = var.existing_oidc_provider_arn
  tfstate_bucket_name        = var.tfstate_bucket_name

  function_arn           = module.api.function_arn
  function_exec_role_arn = module.api.exec_role_arn
  site_bucket_arn        = module.frontend.bucket_arn
  distribution_arn       = module.frontend.distribution_arn
  table_arns             = module.database.table_arns

  tags = var.tags
}
