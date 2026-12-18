terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# GitHub Actions から OIDC で引き受けるロール(決定: ISSUE #52)。AWS のアクセスキーは作らない・置かない。
#   plan ロール        : PR(同じリポジトリのみ)で terraform plan。読み取りだけ。
#   deploy-api ロール  : main 反映後に API のコードを上げる。関数 1 つの更新だけ。
#   deploy-web ロール  : main 反映後に画面を上げる。画面用バケットと配信 1 つだけ。
# terraform apply は CI に任せない(IAM を作れる権限は実質の管理者権限になるため)。人が手元で行う。
# 費用: OIDC プロバイダーと IAM ロールは無料(固定費なし)。

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id

  create_provider = var.existing_oidc_provider_arn == ""
  provider_arn    = local.create_provider ? aws_iam_openid_connect_provider.github[0].arn : var.existing_oidc_provider_arn

  oidc_host = "token.actions.githubusercontent.com"

  # sub(誰が引き受けるか)。
  #   デプロイ: Environment を使うジョブだけ。Environment 側で「main のみ」と必須レビュワーを設定する(docs/deploy.md)。
  #   plan    : このリポジトリの pull_request イベントだけ。sub はベースのリポジトリ名で作られるので、フォークの PR でも
  #             sub は一致しうる。フォークの PR(承認前)を止めているのは、GitHub がそれに id-token と秘密を渡さない挙動と、
  #             リポジトリの設定「外部の共同作業者の承認を必須」(docs/deploy.md)。ワークフローの if は念のための多重防御。
  #   デプロイのロールの信頼ポリシーは、ブランチを見ない。「main のみ」は Environment の設定が守る(docs/deploy.md の必須設定)。
  #   job_workflow_ref などの追加条件は入れていない(下の trust_deploy のコメント)。
  sub_deploy = "repo:${var.github_repository}:environment:${var.deploy_environment}"
  sub_plan   = "repo:${var.github_repository}:pull_request"
}

# --- OIDC プロバイダー ---
# 認証局の拇印は、AWS が GitHub のプロバイダーでは検証に使わないため指定しない。
resource "aws_iam_openid_connect_provider" "github" {
  count = local.create_provider ? 1 : 0

  url            = "https://${local.oidc_host}"
  client_id_list = ["sts.amazonaws.com"]
  tags           = var.tags
}

# --- 信頼ポリシー(aud と sub の両方を固定) ---
# job_workflow_ref(例: .github/workflows/deploy-api.yml@refs/heads/main)の条件は足していない。IAM の OIDC の条件キーに
# 使えるかを、apply も plan もしないこの環境では確かめられず、誤ると本番のデプロイが全部止まるため。API と画面で
# ロールが別なので、足すなら 2 本のポリシーに分けて StringEquals で完全一致にする。守りは Environment の設定に任せる。
data "aws_iam_policy_document" "trust_deploy" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = [local.sub_deploy]
    }
  }
}

data "aws_iam_policy_document" "trust_plan" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.provider_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "${local.oidc_host}:sub"
      values   = [local.sub_plan]
    }
  }
}

# --- deploy-api: API のコード更新(関数 1 つ) ---
resource "aws_iam_role" "deploy_api" {
  name                 = "${var.name_prefix}-deploy-api"
  assume_role_policy   = data.aws_iam_policy_document.trust_deploy.json
  max_session_duration = 3600
  tags                 = var.tags
}

# scripts/deploy-api.sh が呼ぶ: update-function-code、wait function-updated(GetFunction)、get-function-configuration。
# 設定の更新(UpdateFunctionConfiguration)・削除・URL や権限の変更は許さない。
data "aws_iam_policy_document" "deploy_api" {
  statement {
    sid = "UpdateCodeOfTheFunction"
    actions = [
      "lambda:UpdateFunctionCode",
      "lambda:GetFunctionConfiguration",
      "lambda:GetFunction",
    ]
    resources = [var.function_arn]
  }
}

resource "aws_iam_role_policy" "deploy_api" {
  name   = "deploy-api"
  role   = aws_iam_role.deploy_api.id
  policy = data.aws_iam_policy_document.deploy_api.json
}

# --- deploy-web: 画面の S3 への同期と、CloudFront のキャッシュ削除 ---
resource "aws_iam_role" "deploy_web" {
  name                 = "${var.name_prefix}-deploy-web"
  assume_role_policy   = data.aws_iam_policy_document.trust_deploy.json
  max_session_duration = 3600
  tags                 = var.tags
}

# scripts/deploy-web.sh が呼ぶ: s3 sync --delete(ListBucket、PutObject、DeleteObject。大きいファイルの分割転送の中止)、
# cloudfront create-invalidation。バケットのポリシー・設定の変更や、オブジェクトの読み取りは許さない。
data "aws_iam_policy_document" "deploy_web" {
  statement {
    sid       = "ListTheSiteBucket"
    actions   = ["s3:ListBucket"]
    resources = [var.site_bucket_arn]
  }
  statement {
    sid       = "WriteTheSiteObjects"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${var.site_bucket_arn}/*"]
  }
  statement {
    sid       = "InvalidateTheDistribution"
    actions   = ["cloudfront:CreateInvalidation"]
    resources = [var.distribution_arn]
  }
}

resource "aws_iam_role_policy" "deploy_web" {
  name   = "deploy-web"
  role   = aws_iam_role.deploy_web.id
  policy = data.aws_iam_policy_document.deploy_web.json
}

# --- plan: terraform plan のための読み取り専用 ---
resource "aws_iam_role" "plan" {
  name                 = "${var.name_prefix}-plan"
  assume_role_policy   = data.aws_iam_policy_document.trust_plan.json
  max_session_duration = 3600
  tags                 = var.tags
}

# 書き込みは 1 つも許さない。ワークフローは -lock=false で plan するので、ロックファイルへの書き込みも要らない。
# 許可は、管理しているリソースの ARN に限る。例外は、リソース単位の制限ができない一覧系(下の ListWithoutResourceScope)だけ。
# 一覧は、provider が各リソースの更新前の状態を読むときの動作から見積もったもの。足りなければ plan が
# AccessDenied で止まり、足りない操作名が出る(docs/deploy.md「権限が足りないとき」)。
data "aws_iam_policy_document" "plan" {
  # state の読み取り。ロック(.tflock)は取らない。
  statement {
    sid       = "ReadTfstateObject"
    actions   = ["s3:GetObject"]
    resources = ["arn:aws:s3:::${var.tfstate_bucket_name}/${var.tfstate_key}"]
  }
  statement {
    sid       = "ListTfstateBucket"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.tfstate_bucket_name}"]
  }

  # 画面用バケットの設定(バケット自体への Get / List。オブジェクトの中身は読めない)
  statement {
    sid       = "ReadSiteBucketSettings"
    actions   = ["s3:Get*", "s3:List*"]
    resources = [var.site_bucket_arn]
  }

  # CloudFront の配信、OAC、ポリシー(マネージド・自作とも)
  statement {
    sid = "ReadCloudFront"
    actions = [
      "cloudfront:GetDistribution",
      "cloudfront:GetDistributionConfig",
      "cloudfront:GetOriginAccessControl",
      "cloudfront:GetOriginAccessControlConfig",
      "cloudfront:GetCachePolicy",
      "cloudfront:GetCachePolicyConfig",
      "cloudfront:GetOriginRequestPolicy",
      "cloudfront:GetOriginRequestPolicyConfig",
      "cloudfront:ListTagsForResource",
    ]
    resources = [
      var.distribution_arn,
      "arn:aws:cloudfront::${local.account_id}:origin-access-control/*",
      "arn:aws:cloudfront::${local.account_id}:cache-policy/*",
      "arn:aws:cloudfront::${local.account_id}:origin-request-policy/*",
      # 管理ポリシー(Managed-CachingOptimized など)は、アカウント ID の代わりに aws が入る
      "arn:aws:cloudfront::aws:cache-policy/*",
      "arn:aws:cloudfront::aws:origin-request-policy/*",
    ]
  }

  # 名前でポリシーを引く data ソース(Managed-CachingOptimized など)が使う一覧。CloudFront の一覧系は
  # リソース単位で絞れない。読み取りの一覧だけで、書き込みは含まない。
  statement {
    sid = "ListWithoutResourceScope"
    actions = [
      "cloudfront:ListCachePolicies",
      "cloudfront:ListOriginRequestPolicies",
      "cloudfront:ListOriginAccessControls",
    ]
    resources = ["*"]
  }

  # Lambda(関数、関数URL、リソースベースのポリシー、タグ)。関数 1 つ。
  statement {
    sid       = "ReadTheFunction"
    actions   = ["lambda:Get*", "lambda:List*"]
    resources = [var.function_arn, "${var.function_arn}:*"]
  }

  # IAM: 実行ロールと、この構成が作る CI のロール、OIDC プロバイダーの読み取り
  statement {
    sid = "ReadRoles"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
    ]
    resources = [
      var.function_exec_role_arn,
      "arn:aws:iam::${local.account_id}:role/${var.name_prefix}-*",
    ]
  }
  statement {
    sid = "ReadOidcProvider"
    actions = [
      "iam:GetOpenIDConnectProvider",
      "iam:ListOpenIDConnectProviderTags",
    ]
    resources = [local.provider_arn]
  }

  # DynamoDB(テーブルの属性、TTL、バックアップ設定、タグ)
  statement {
    sid       = "ReadTables"
    actions   = ["dynamodb:Describe*", "dynamodb:ListTagsOfResource"]
    resources = values(var.table_arns)
  }

  # CloudWatch Logs。DescribeLogGroups は名前の接頭辞で引くため、ロググループ全体(log-group:*)への許可が要る。
  statement {
    sid       = "ReadLogGroups"
    actions   = ["logs:DescribeLogGroups", "logs:ListTagsForResource", "logs:ListTagsLogGroup"]
    resources = ["arn:aws:logs:${data.aws_region.current.region}:${local.account_id}:log-group:*"]
  }

  # Budgets(Terraform で作っているときだけ使う)
  statement {
    sid = "ReadBudget"
    actions = [
      "budgets:ViewBudget",
      "budgets:DescribeBudgetActionsForBudget",
      "budgets:ListTagsForResource",
    ]
    resources = ["arn:aws:budgets::${local.account_id}:budget/hanare-monthly"]
  }
}

resource "aws_iam_role_policy" "plan" {
  name   = "plan-readonly"
  role   = aws_iam_role.plan.id
  policy = data.aws_iam_policy_document.plan.json
}
