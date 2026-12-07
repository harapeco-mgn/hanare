# 画面の初回デプロイ(S3 + CloudFront)

`packages/web` のビルド成果物を S3 に置き、CloudFront で公開する手順と構成。環境は prod のみ、独自ドメインなし(`https://<配信ID>.cloudfront.net/`)。
設計書の「インフラ(AWS + Terraform)(案)」の節を、画面だけに絞って実際に動かす。API・DB・ログイン・GitHub Actions からの自動デプロイは対象外(別の ISSUE)。

`aws` と `terraform apply` は人が実行する。AI は実行しない。鍵・アカウント ID・実バケット名は、リポジトリにも ISSUE にも書かない。

## 全体の流れ

1. AWS の事前準備(下記)
2. tfstate 用バケットを作る(`terraform/bootstrap/`)
3. 画面用の構成を作る(`terraform/envs/prod`)
4. 画面をビルドして上げる(`scripts/deploy-web.sh`)
5. 確認する

## 1. AWS の事前準備(人)

- アカウントの無料/有料プランの状態を確認する。
- 作業用の IAM ユーザーまたはロールを用意する(ルートの鍵は使わない)。
- リージョンを決める。
- AWS Budgets に月予算を作り、超えそうならメールで知らせる設定にする。
- CloudFront の定額プラン Free に申し込めるか、Terraform でどう指定するかを確認する(後述「未確認の点」)。
- Terraform の版を確認する。`use_lockfile` が使える版が要る(下記では `>= 1.11` と書いたが、**使える版は人が確認する**)。

## 2. tfstate 用バケット(`terraform/bootstrap/`)

バケットを手作業の `aws` コマンドで作らず、Terraform で作る。state はこの構成だけローカルに置く(`*.tfstate*` は `.gitignore` 済み。コミットしない)。バケットは、バージョニング・SSE-S3・パブリックアクセス全ブロック・`prevent_destroy` を付ける。ロック用の DynamoDB は作らない。

リポジトリの `terraform/bootstrap/` と同じ内容(そのまま写して使える)。

`terraform/bootstrap/main.tf`

```hcl
# tfstate 用のバケットだけを作る。state は最初だけローカルに置く(この構成では backend を使わない)。
terraform {
  required_version = ">= 1.11" # use_lockfile を使う本体側に合わせる。使える版は人が確認する
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

resource "aws_s3_bucket" "tfstate" {
  bucket = var.bucket_name

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256" # SSE-S3
    }
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket                  = aws_s3_bucket.tfstate.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
```

`terraform/bootstrap/variables.tf`

```hcl
variable "bucket_name" {
  type        = string
  description = "tfstate を置く S3 バケットの名前(全世界で一意)"
}

variable "aws_region" {
  type        = string
  description = "リージョン"
}
```

`terraform/bootstrap/outputs.tf`

```hcl
output "bucket_name" {
  value = aws_s3_bucket.tfstate.bucket
}
```

手順:

```sh
cd terraform/bootstrap
terraform init
terraform plan  -var bucket_name=<tfstate 用バケット名> -var aws_region=<リージョン>
terraform apply -var bucket_name=<tfstate 用バケット名> -var aws_region=<リージョン>
```

出力の `bucket_name` を控える。ローカルの state ファイルは失くさないこと(失くしてもバケットは残るが、`import` が要る)。

## 3. 画面用の構成(`terraform/modules/frontend`、`terraform/envs/prod`)

`modules/frontend` が作るもの:

- `aws_s3_bucket`(非公開)+ `aws_s3_bucket_public_access_block`(全ブロック)+ SSE-S3
- `aws_cloudfront_origin_access_control`(`s3` / `sigv4` / `always`)
- `aws_cloudfront_distribution`: `default_root_object = "index.html"`、https へリダイレクト、AWS マネージドのキャッシュポリシー(`Managed-CachingOptimized`)、圧縮 on、既定の証明書。後から `/api/*` の origin と動作を足せる形(コメントで場所を示してある)。
- `aws_s3_bucket_policy`: `cloudfront.amazonaws.com` に `s3:GetObject` を許し、Condition は `AWS:SourceArn` = この配信の ARN

変数は `bucket_name` / `tags`。出力は `bucket_name` / `distribution_id` / `domain_name`。

作らないもの: ログ、WAF、独自ドメイン、Route 53、ACM、CloudWatch Logs。

`envs/prod` の backend は S3 のロック機能を使う。実バケット名は書かず、`init` で渡す。

```hcl
terraform {
  required_version = ">= 1.11" # 使える版は人が確認する
  backend "s3" {
    key          = "prod/terraform.tfstate"
    use_lockfile = true
    encrypt      = true
  }
}
```

```sh
cd terraform/envs/prod
terraform init -backend-config="bucket=<tfstate 用バケット名>" -backend-config="region=<リージョン>"
terraform plan  -var bucket_name=<画面用バケット名> -var aws_region=<リージョン>
```

`plan` の結果が、S3(非公開)・OAC・CloudFront・バケットポリシー以外の有料リソースを含まないことを確かめてから `apply` し、出力(`bucket_name`、`distribution_id`、`domain_name`)を控える。

## 4. デプロイ(`scripts/deploy-web.sh`)

リポジトリのルートで、main の最新を取ってから実行する。

```sh
git switch main && git pull
scripts/deploy-web.sh --dry-run <画面用バケット名> <配信ID>   # 先に宛先を確かめる(何も実行しない)
BUCKET=<画面用バケット名> DIST_ID=<配信ID> scripts/deploy-web.sh
```

引数でも環境変数でも渡せる(引数が優先)。どちらかが未設定なら、何も実行せず終了する。実行前に必ず `宛先: <バケット> / <配信ID>` を表示する(`--dry-run` でも同じ)。**前に使った `BUCKET` / `DIST_ID` が環境変数に残っていないか、先にこの表示で確認する**(確認の入力は求めない。自動化で使えなくなるため)。やることは次の順:

1. `pnpm --filter @hanare/web build`
2. `aws s3 sync packages/web/dist s3://<バケット> --delete`
3. `aws cloudfront create-invalidation --distribution-id <配信ID> --paths "/*"`

ビルド後に `packages/web/dist/index.html` が無ければ、`aws` を呼ばずに非0で終わる(空の `dist` で `--delete` して全消しするのを防ぐ)。`--dry-run` はビルドしないので、この確認も飛ばす。

`--delete` で、バケットにあって `dist` に無いファイルは消える。宛先を間違えないよう、必ず先に `--dry-run` を見る。

## 5. 確認

ビルド成果物に絶対パス参照が無いこと(`base: "./"` が効いていること)。

```sh
pnpm --filter @hanare/web build
grep -nE '(src|href)="/' packages/web/dist/index.html   # 何も出なければ OK(終了コード 1)
```

公開後:

- `https://<配信ID>.cloudfront.net/` で画面が開き、ゲームが操作できる(スマホ幅も)。
- S3 の直接 URL は 403。
- 再読込や、ルート以外のパスで破綻しないか(単一ページのため 403/404 のフォールバックは不要の想定。要確認)。
- Billing で当月の想定費用が $0。

## 未確認の点(人が確認)

- CloudFront の定額プラン Free を Terraform で指定できるか。**未確認。人が確認する。** `modules/frontend/main.tf` には推測で書かず、コメントで示してある。指定できない場合は、コンソールで作って `terraform import` するか、コンソール運用にするかを決める。
- Free でも S3 オリジン + OAC が使えるか、許容量を超えたときに請求されない仕様か。
- tfstate 用 S3 の保管料と Budgets の無料枠。
- `use_lockfile` が使える Terraform の版。
- ここに載せた Terraform は、`terraform fmt` / `init -backend=false` / `validate` までは通した。`plan` / `apply` は未実行(認証情報が要るため)。AWS プロバイダの版指定(`~> 6.0`)も、人が実環境で確かめる。
- `.terraform.lock.hcl` はコミットしていない。最初の `terraform init` 後に、人が生成して扱いを決める。

## 人の対応・割り切り(この ISSUE では扱わない)

- AWS Budgets は Terraform 化しない。人がコンソールで作る。
- tfstate 用バケットはバージョニングで古い版が溜まり続ける。期限切れ(ライフサイクル)の設定は後続。
- 後続の ISSUE または人の対応: TLS を強制するバケットポリシー、セキュリティヘッダ(レスポンスヘッダポリシー)、IAM の最小権限、`*.tfvars` の `.gitignore`。
- `.terraform.lock.hcl` をコミットするかどうかは人が決める。
- 独自ドメインなしの CloudFront(既定の証明書)は、TLS の最低版を指定できない。

## 後続(別の ISSUE)

GitHub Actions + OIDC による自動デプロイ。
