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
  aws_region  = var.aws_region
  tags        = var.tags
}
