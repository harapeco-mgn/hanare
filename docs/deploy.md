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
- 作業用の IAM ユーザーまたはロールを用意する(ルートの鍵は使わない)。ルートには MFA を付け、アクセスキーは作らない(`aws iam get-account-summary --query "SummaryMap.[AccountMFAEnabled,AccountAccessKeysPresent]"` が `[1, 0]` になる)。
- 別の AWS アカウント(仕事用など)の認証を上書きしないよう、花れ離れ用には名前付きプロファイルを使う。`aws login --profile hanare` でログインし、以後の `terraform`・`scripts/deploy-*.sh`・`aws` には `AWS_PROFILE=hanare` を付ける。`default` を上書きしない。実行前に `aws sts get-caller-identity --profile hanare` で、意図したアカウントの IAM ユーザーであること(`:root` でないこと)を確かめる。
- リージョンを決める。
- AWS Budgets に月予算を作り、超えそうならメールで知らせる設定にする。
- プランなし(従量課金)で配信する。定額プラン Free は申し込まない(後述「CloudFront の料金プランの方針」)。
- AWS の無料利用枠(Free Tier)を使っているアカウントかどうかを、自分で確認しておく(定額プランの対象外と書かれているため)。花れ離れのアカウントは Free Tier であることを、オーナーが確認済み。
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

作らないもの: ログ、WAF、独自ドメイン、Route 53、ACM、CloudWatch Logs(API 側は下の「API の初回構築」)。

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
scripts/deploy-web.sh --dry-run <画面用バケット名> <配信ID> https://<domain_name>   # 先に宛先を確かめる(何も実行しない)
BUCKET=<画面用バケット名> DIST_ID=<配信ID> SITE_URL=https://<domain_name> scripts/deploy-web.sh
```

3 つ目の引数 `<サイトURL>`(または環境変数 `SITE_URL`。引数が優先)は、共有カード(OGP)の `og:url`・`og:image` を絶対 URL にするために使う。値は `terraform output domain_name` の `https://` を付けたもの。スクリプトは terraform も aws も呼んで調べない。`https://` で始まり、ホスト部が英数字と `.` `-` だけで、パスなし(末尾の `/` は可)でなければ、何も実行せず非0で終わる。未指定でも警告を出して続ける(その場合 `og:url`・`og:image` は入らない)。ビルドには指定があるときだけ `VITE_SITE_URL` として渡し、無いときはシェルに残った値も渡さない。

引数でも環境変数でも渡せる(引数が優先)。どちらかが未設定なら、何も実行せず終了する。実行前に必ず `宛先: <バケット> / <配信ID>` と `サイトURL: <URL または なし>` を表示する(`--dry-run` でも同じ)。**前に使った `BUCKET` / `DIST_ID` が環境変数に残っていないか、先にこの表示で確認する**(確認の入力は求めない。自動化で使えなくなるため)。やることは次の順:

1. `pnpm --filter @hanare/web build`
2. `aws s3 sync packages/web/dist s3://<バケット> --delete`
3. `aws cloudfront create-invalidation --distribution-id <配信ID> --paths "/*"`

共有カードの画像は `packages/web/public/ogp-v1.png`(`pnpm --filter @hanare/web ogp` で作り直せる)。絵を変えるときは `ogp-v2.png` のように改名し、`packages/web/src/ogp/inject.ts` の `OGP_IMAGE_FILE` も合わせる(X は画像を URL ごとに長く覚えているため)。

ビルド後に `packages/web/dist/index.html` が無ければ、`aws` を呼ばずに非0で終わる(空の `dist` で `--delete` して全消しするのを防ぐ)。`--dry-run` はビルドしないので、この確認も飛ばす。

`--delete` で、バケットにあって `dist` に無いファイルは消える。宛先を間違えないよう、必ず先に `--dry-run` を見る。

## 5. 確認

ビルド成果物に絶対パス参照が無いこと(`base: "./"` が効いていること)。

```sh
pnpm --filter @hanare/web build
grep -nE '(src|href)="/' packages/web/dist/index.html   # 何も出なければ OK(終了コード 1)
```

サイトURL を渡したビルドの確認(`VITE_SITE_URL` なしでは `og:url`・`og:image` が出ないこと、あると出ること):

```sh
pnpm --filter @hanare/web build && grep -c 'og:image' packages/web/dist/index.html          # 未設定: 0
VITE_SITE_URL=https://<domain_name> pnpm --filter @hanare/web build && grep 'og:' packages/web/dist/index.html
```

公開後:

- `curl -I https://<domain_name>/ogp-v1.png` が 200 で `content-type: image/png`。
- `curl -s https://<domain_name>/ | grep -i og:` の `og:url`・`og:image` が、正しい絶対 URL(`https://<domain_name>/` と `https://<domain_name>/ogp-v1.png`)。
- X の投稿画面に URL を貼って、題名と画像のカードが出る(投稿はしない)。画像に人がいなくて、場面が分かる要素もないこと。

- `https://<配信ID>.cloudfront.net/` で画面が開き、ゲームが操作できる(スマホ幅も)。
- S3 の直接 URL は 403。
- 再読込や、ルート以外のパスで破綻しないか(単一ページのため 403/404 のフォールバックは不要の想定。要確認)。
- Billing で当月の想定費用が $0。

## CloudFront の料金プランの方針

決定: 花れ離れの AWS アカウントは AWS の無料利用枠(Free Tier)で、公式ドキュメントでは Free Tier のアカウントは定額プランを使えないと書かれている。そのため、**このアカウントでは定額プラン Free を申し込まず、現行の従量課金(プランなし)の構成を変えない**。`aws_pricingplanmanager_subscription` も Terraform に足さない。Budgets を先に作ってから `apply` する点は変わらない。

出典: AWS Pricing Plan Manager ユーザーガイド https://docs.aws.amazon.com/PricingPlanManager/latest/UserGuide/plans.html の "Account Requirements" に "Free Tier accounts cannot use CloudFront Flat-Rate Plans." とある。これは「Free Tier のアカウントは対象外」という条件で、すべてのアカウントが対象外という意味ではない。

今回は不要(やらない・確かめない):

- 定額プランの申し込み、プラン用の Terraform(`aws_pricingplanmanager_subscription`)、AWS プロバイダの版を 6.69.0 以上へ上げる確認。
- Free プランに必要な WAF の web ACL を足すこと(「有料の WAF は入れない」の方針との相談も要らない)。
- `*.cloudfront.net` だけで Free プランが使えるかの調査。

将来、再検討する条件(どれかを満たしたとき、別 ISSUE で扱う):

- アカウントが Free Tier でなくなった(有料プランへ移った、など)。移った後も使えるかは、その時点の公式ドキュメントで確かめる。
- 従量課金の請求が Budgets の予算を継続して超える、または超えそうになった。
- 独自ドメイン、API、WAF など、定額プランの内容(CDN に WAF・DNS などを含む)が役に立つ構成に広げる。

以下は公開資料で確かめた事実と、再検討するときのための未確認の点。

事実(公開資料):

- Terraform AWS プロバイダ: `aws_pricingplanmanager_subscription` の追加は issue #49232 で決まり、bot のコメントでは v6.69.0 でリリース済み。 https://github.com/hashicorp/terraform-provider-aws/issues/49232
- Free プラン(AWS の公式ドキュメント。 https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html 、発表: https://aws.amazon.com/about-aws/whats-new/2026/09/cloudfront-flat-rate-pricing-plans-api/ ):
  - 1 プラン = 配信 1 つ + apex ドメイン 1 つまで。
  - WAF の web ACL を配信に関連付ける必要がある(費用はプランに含まれる)。
  - アカウントあたり Free は 3 個まで。
  - 含まれる量はリクエスト月 100 万・転送 100 GB。超過時の追加請求は無いが、継続して超えると配信が調整されうる。
  - S3 オリジンは OAC で使える。
  - 申し込みは即時で承認不要。
  - プランに入っている間は配信を削除できない(先に解約する)。
  - **AWS の無料利用枠(Free Tier)を使っているアカウントは対象外**と書かれている。

未確認(再検討するときに人が確認する。今回は不要):

- `aws_pricingplanmanager_subscription` のドキュメントページと、Free を指定する引数名(issue の例は `plan_tier = "PRO"`)。
- 使う AWS プロバイダの版が 6.69.0 以上か。人が `terraform init` で確認する(現状の指定は `~> 6.0`)。
- (再検討するとき)その時点でアカウントが Free Tier かどうか。今は Free Tier であることをオーナーが確認済み。
- `*.cloudfront.net` だけ(独自ドメインなし)で Free プランが使えるか。記載が見つかっていない。
- Free プランに必要な WAF の web ACL と、CLAUDE.md の「有料の WAF は入れない」との関係(相談事項)。

## 未確認の点(人が確認)

- 通常の CloudFront(プランなし)の無料枠の最新の量。少量なら小さい見込みだが、**未確認**。Billing と Budgets で確かめる。
- tfstate 用 S3 の保管料と Budgets の無料枠。
- `use_lockfile` が使える Terraform の版。
- ここに載せた Terraform は、`terraform fmt` / `init -backend=false` / `validate` までは通した。`plan` / `apply` は未実行(認証情報が要るため)。AWS プロバイダの版指定(`~> 6.0`)も、人が実環境で確かめる。
- `.terraform.lock.hcl` はコミットしていない。最初の `terraform init` 後に、人が生成して扱いを決める。

## 人の対応・割り切り(この ISSUE では扱わない)

- AWS Budgets は、既定ではコンソールで作る。Terraform で作りたいときは `budget_notification_email` を渡す(API の初回構築)。
- tfstate 用バケットはバージョニングで古い版が溜まり続ける。期限切れ(ライフサイクル)の設定は後続。
- 後続の ISSUE または人の対応: TLS を強制するバケットポリシー、セキュリティヘッダ(レスポンスヘッダポリシー)、IAM の最小権限、`*.tfvars` の `.gitignore`。
- `.terraform.lock.hcl` をコミットするかどうかは人が決める。
- 独自ドメインなしの CloudFront(既定の証明書)は、TLS の最低版を指定できない。

## API の初回構築(DynamoDB + Lambda + CloudFront の `/api/*`)

`terraform/modules/database`、`terraform/modules/api` と、`modules/frontend` への `/api/*` の追加。コードは Terraform では上げない(決定 #28): Terraform は「何もしない入れ物」の関数を作り、コードの更新はアプリのデプロイ(`scripts/deploy-api.sh`。下の「API のデプロイ」)で行う。ここでは構築までを書く。`terraform apply`・`aws` は人が実行する。

### 作るもの(固定費なし)

- DynamoDB 3 テーブル(プロビジョンド)。容量は `packages/api/src/db/config.ts` の `CAPACITY` と同じで、合計は RCU 25 / WCU 23(無料枠は 25 / 25)。sessions は `expires_at` の TTL。scores のランキング GSI(`ranking`)は、射影に `user_id`・`name_key`・`score`・`turns`・`created_at` を含める(`session_id`・`board`・`rank_key` は常に入る)。退会(`DELETE /me`)とランキングの表示名が、この射影に依存する。外さない。
- Lambda(Arm、Node.js 22、メモリ 512MB、タイムアウト 30 秒、予約同時実行 5)+ 関数URL(`AWS_IAM`)+ 実行ロール(DynamoDB の該当テーブルと GSI への Get/Put/Update/Delete/Query/BatchGet/BatchWrite、署名鍵のパラメータへの `ssm:GetParameter`、ログへの書き込みだけ)+ ログ(保存 7 日)。
- CloudFront: OAC(`lambda` タイプ)、`/api/rankings`(30 秒キャッシュ)、`/api/*`(`Managed-CachingDisabled`、`Managed-AllViewerExceptHostHeader`、GET/HEAD/OPTIONS/PUT/POST/PATCH/DELETE)。`Cookie` はオリジンへ、`Set-Cookie` はビューアへ通る。
- 任意: AWS Budgets(`budget_notification_email` を渡したときだけ)。

作らないもの: API Gateway、NAT Gateway、RDS、Secrets Manager、有料 WAF、独自ドメイン、常時起動のサーバー。

### `/api` の接頭辞

アプリのルートは `/sessions`、`/rankings` など接頭辞なし。CloudFront はパスをそのまま渡すので、Lambda の入口(`packages/api/src/lambda.ts`)で先頭の `/api` を外してから処理する(CloudFront Function は使わない。部品が増えず、手元のテストで確かめられるため)。画面からは `/api/sessions` のように呼ぶ。

### OAC と本文のハッシュ(画面側への申し送り)

関数URL を OAC で守ると、`POST`/`PUT` の本文を CloudFront は署名に含められない。AWS のドキュメントでは、これらのメソッドで呼ぶクライアントが、本文の SHA-256(16 進)を `x-amz-content-sha256` ヘッダに付けて CloudFront へ送る必要がある。付けないと、Lambda 側の署名検証で失敗する(403 になることがある)。CloudFront は、ビューア(ブラウザ)が付けたこのヘッダをオリジンへそのまま渡すだけで、自分では計算しない。付けるのは画面側(#40・#41)の責務で、付け忘れると本文つきの POST/PUT/PATCH が 403 になる。

- 画面(`packages/web`、#40・#41)は、本文のある `POST`/`PUT`/`PATCH` で `crypto.subtle.digest("SHA-256", body)` を計算して、このヘッダを付ける。
- 本文のない `POST /logout` と `POST /sessions` にも、念のため空の本文のハッシュ(`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`)を付ける。`DELETE /me` は本人確認のパスワードを JSON の本文で送るので、空ではなく、その本文のハッシュを付ける。
- 構築後に、本文つきの `POST` で確かめる(下の「確認」)。ヘッダなしで失敗し、付けて通ることを見る。通らない場合は、別の方式(たとえば Lambda 側で `AWS_IAM` を使わず、別の共有の秘密を使う方式)を相談する。

### 人の作業(順番)

1. **請求の見張り(Budgets)を確認する。`apply` より先に、必ず。** コンソールで月額予算とアラート(超えそうならメール)を作る。または手順 2 の `budget_notification_email` を渡して Terraform で作る。何もしないと、Budgets なしで `apply` できてしまう。Budgets は最初の 2 つまで無料。WAF を置かないので、DoS で CloudFront のリクエスト課金を膨らませられる。Budgets が実質の警報になる。
2. `terraform/envs/prod/terraform.tfvars` を用意する(`terraform.tfvars.example` を写す。gitignore 済み)。`bucket_name`、`aws_region`、`name_blocklist` を入れる。
   - `name_blocklist`: 表示名に使えない言葉のカンマ区切り。運営なりすましの名前(例: `admin`)も入れる。語はリポジトリに置かない。`TF_VAR_name_blocklist` 環境変数で渡してもよい。空だと何も弾かず、起動時に警告ログが出る。
   - `budget_notification_email`: 渡すと Budgets を作る。手順 1 でコンソールに作ったなら空のまま。
3. 予約同時実行を確かめる。Lambda は、アカウントの同時実行の上限から未予約の分(最低 10)を残した範囲でしか予約できない。上限が 10 のアカウントでは 1 つも予約できず、`apply` が失敗する。マネジメントコンソールの Lambda の「ダッシュボード」の「アカウントレベルの同時実行」で上限を見る。
   - 上限が 15 以上なら、既定の 5 のままでよい(予約は「上限 - 10」まで)。
   - 上限が小さいなら、Service Quotas で引き上げを申請する。待てないときは `reserved_concurrency = 0` で先に進める。注意: Terraform の変数での 0 は「予約しない(無効化)」で、AWS 上の予約 0(関数の全停止)とは意味が違う。0 を渡しても関数は止まらず、上限を共有して動く。ただし、その間は登録・ログインの連打への歯止め(決定 #27)が効かないので、公開は引き上げ後にする。
4. 署名鍵を SSM に登録する(`apply` の前後どちらでもよいが、初回のログインまでに)。値は共有しない。ログにも貼らない。

```sh
aws ssm put-parameter --name /hanare/prod/session-key --type SecureString \
  --value "$(openssl rand -base64 32)" --region <リージョン>
```

名前を変えるなら `session_key_param_name` も合わせる。標準パラメータで、暗号化は AWS 管理キー(`aws/ssm`)なので追加の KMS の許可は要らない(自分のキーを使うなら、実行ロールに `kms:Decrypt` を足す)。鍵を差し替えると、発行済みのログインは無効になる(Lambda のキャッシュは 5 分)。
5. `plan` を確かめる。

```sh
cd terraform/envs/prod
terraform init -backend-config="bucket=<tfstate 用バケット名>" -backend-config="region=<リージョン>"
terraform plan
```

見るもの:

- API Gateway、NAT Gateway、RDS、Secrets Manager、WAF、Route 53 / ACM(独自ドメイン)が含まれない。
- DynamoDB の容量: 出力 `dynamodb_total_capacity` が RCU 25 以下、WCU 25 以下(23)。
- 画面の S3 とバケットポリシーが作り直しにならない(CloudFront の配信は更新のみ)。
- CloudWatch のロググループの `retention_in_days = 7`。
- 新しい AWS プロバイダ `hashicorp/archive`(空の関数の zip を作るため)が `init` で入る。

6. `terraform apply`。
7. 出力 `api_function_name` を控える(`scripts/deploy-api.sh` が使う)。コードを上げるまで、`/api/*` は 503(`not_deployed`)を返す。

### 確認

- 関数URL を直接叩くと 403(AC-4): `curl -i "$(terraform output -raw api_function_url)health"`。
- CloudFront 経由はキャッシュされない(AC-5): `curl -sI https://<domain_name>/api/health` を 2 回。`x-cache` が `Miss from cloudfront`(または `Error from cloudfront`)。`/api/rankings` は 2 回目が `Hit from cloudfront`(30 秒以内)。
- ログの保存が 7 日(AC-6)。
- 本文つきの `POST` が、`x-amz-content-sha256` を付けたときだけ通る(上の「OAC と本文のハッシュ」)。
- Budgets があること(「人の作業」の手順 1。`apply` の前に済ませている)。

### 割り切り・注意

- scrypt を使う `/login`、`/users` などの CPU 攻撃で、予約同時実行(5)を使い切ると、ゲームの API も止まる。IP ごとの制限は入れない(決定 #27)。アプリ内の同時実行の制限や、`/login` 用の別関数への分離は、必要になったら別 ISSUE で扱う。
- `POST /sessions` は認証なしで作れる。sessions の書き込み容量(8 WCU)が尽きると、500(安全側に閉じる)になる。正規の遊び始めも巻き込まれるので、Budgets と CloudWatch のログで見る。
- DynamoDB の SDK は、容量超過のときに自動で再試行する。待ちは Lambda のタイムアウト(30 秒)で打ち切られる。
- 退会は最悪で約 10 秒強。CloudFront の待ち時間(40 秒)は Lambda のタイムアウトより長くしてある。
- テーブルは削除保護あり(`table_deletion_protection`)。消すときは先に `false` にして `apply` する。PITR(継続バックアップ)は有料なので付けていない。
- `.terraform.lock.hcl` は上と同じく、人が扱いを決める。

## API のデプロイ(`scripts/deploy-api.sh`)と公開後確認

「API の初回構築」の続き。Terraform が作った「何もしない入れ物」の関数に、コードを上げる。`aws` は人が実行する。AI は実行しない。署名鍵・パスワード・復旧コード・ブロック語は、リポジトリにも ISSUE にも貼らない。

### 署名鍵の登録(人。初回のログインまでに)

SecureString で、値は `openssl rand -base64 32` の出力(32 バイト以上の base64)。**末尾に改行を入れない**(`tr -d '\n'` で落とす。改行が入るとアプリが不正な鍵として拒否し、ログインと登録が 500 になる)。名前は `/hanare/prod/session-key`(変えるなら Terraform の `session_key_param_name` も合わせる。Lambda の環境変数 `SESSION_KEY_PARAM` に入る)。値をコマンドの引数に出さない(プロセス一覧やシェルの履歴に残るため)よう、0600 の一時ファイルで渡し、使ったら消す。

```sh
umask 077; K=$(mktemp); openssl rand -base64 32 | tr -d '\n' > "$K"
aws ssm put-parameter --name /hanare/prod/session-key --type SecureString \
  --value "file://$K" --region <リージョン>
rm -f "$K"
```

登録の確認は、値を表示せずに存在だけ見る(`--with-decryption` を付けない)。

```sh
aws ssm get-parameter --name /hanare/prod/session-key --region <リージョン> --query 'Parameter.[Name,Type,Version]' --output text
# /hanare/prod/session-key   SecureString   1
```

### デプロイ

リポジトリのルートで、main の最新を取ってから実行する。`zip` コマンドが要る(無ければスクリプトが止まる)。

```sh
git switch main && git pull
scripts/deploy-api.sh --dry-run hanare-api   # 先に宛先とコマンドを確かめる(何も実行しない)
scripts/deploy-api.sh hanare-api
```

関数名は Terraform の出力 `api_function_name`(既定 `hanare-api`)。**既定値を持たず、引数(または `FUNCTION_NAME`。引数が優先)が必須**で、未指定・不正(`[A-Za-z0-9_-]` 以外、64 文字超、先頭が `-`)なら何も実行せず非0で終わる。実行前に必ず `宛先: <関数名>` を表示する(前に使った `FUNCTION_NAME` が残っていないか、ここで確かめる。確認の入力は求めない)。やることは次の順:

1. `pnpm --filter @hanare/api build`(`packages/api/build.mjs` が esbuild を呼ぶ。`packages/api/dist/lambda.mjs` の 1 ファイル。ESM の 1 ファイルで依存の `require` が動くよう、先頭に `createRequire` の banner を付けている。`packages/api/src/lambdaBuild.test.ts` が、ビルドした成果物を読み込んで `/api/health` に答えることを確かめる)。成果物が無い・空なら `aws` を呼ばず非0。
2. 成果物 `lambda.mjs` 自体の SHA-256(16 進)と、デプロイするコミット(`git rev-parse --short HEAD`。取れなければ「不明」、未コミットの変更があれば末尾に `-dirty`)を表示する。`shasum` も `sha256sum` も無ければ SHA-256 の表示だけ省く(失敗にはしない)。build の前に古い `lambda.mjs` を消すので、build が失敗・未生成のときに古い成果物が上がることはない(`--dry-run` では消さない)。
3. `zip -q -j <一時ディレクトリ>/function.zip packages/api/dist/lambda.mjs`(一時ディレクトリは終了時に消える)。サイズを表示し、40MB を超えたら警告、50MB(zip の直接アップロードの上限)を超えたら `aws` を呼ばず非0。
4. `aws lambda update-function-code --function-name <名> --zip-file fileb://<zip>`(応答には環境変数が含まれるため、`--query LastUpdateStatus` だけ取る)
5. `aws lambda wait function-updated --function-name <名>`
6. `aws lambda get-function-configuration --function-name <名>` から、版・最終更新・ハンドラ・ランタイム・更新の状態を表示して確かめる(Lambda の CodeSha256 も出るが、zip 全体のハッシュで、zip にファイルの更新時刻が入るため、内容が同じでも build し直すと変わる。**比較には使わない**)。ハンドラが `lambda.handler` でない、更新の状態が `Successful` でないときは非0。

`--publish` は付けない。関数URL(CloudFront のオリジン)は `$LATEST` を指す構成で、版を発行しても向き先は変わらない。戻すための履歴は「前の成果物で再実行」で足りる。環境変数(`NAME_BLOCKLIST`、`SESSION_KEY_PARAM` など)は Terraform の管轄で、スクリプトは読まず・書かず・表示しない。関数の削除や設定の更新は含めない。

更新の確認: 表示された「最終更新」が今の時刻に近いこと。ハンドラ・状態・最終更新・**`lambda.mjs` の SHA-256**・コミットを控える(ロールバックの確認に使う)。`CodeSha256` は控えても比べない。

#### デプロイを実行する IAM の最小権限

`lambda:UpdateFunctionCode`・`lambda:GetFunctionConfiguration`・`lambda:GetFunction`(`wait function-updated` が使う)を、**関数の ARN 1 つ**(`arn:aws:lambda:<リージョン>:<アカウント>:function:<関数名>`)に限って許可する。ほかは要らない。CI(#52)から呼ぶときも、同じ最小権限を OIDC のロール(`hanare-ci-deploy-api`)に付けている(下の「自動デプロイ」)。

### 表示名のブロック語の設定と確認(`NAME_BLOCKLIST`)

運営なりすまし(例: `admin`)や使わせたくない言葉は、Terraform の変数 `name_blocklist`(カンマ区切り)で渡す(「API の初回構築」の人の作業の手順 2)。語はリポジトリに置かない。変えたら `terraform apply` し、関数の環境変数に入る(コードの再デプロイは要らない)。空だと何も弾かず、起動時に `name_blocklist_empty` の警告ログが出る。

確認は、ブロック語(自分が設定した語)で登録して 400 `name_not_allowed` になること。下の手順の登録を、その語で 1 回試す。

### 公開後確認(人。AC-2・AC-3)

`<domain_name>` は `terraform output domain_name`。次を順に行う。**テスト用のユーザーは最後に退会で消す**。パスワードと復旧コードは端末の履歴に残さない(下の `read -s` を使う)。

#### (a) ランキング取得(AC-3)

```sh
curl -i https://<domain_name>/api/rankings
```

`HTTP/2 200`、本文が `{"board": ..., "entries": [...]}`(まだ誰もいなければ `entries` は空)。`x-cache` ヘッダを見る(最初は `Miss from cloudfront`)。

#### (b) 登録・ログイン・遊ぶ・送信・ランキング・退会

本文のある要求は、**本文の SHA-256(16 進)を `x-amz-content-sha256` に付ける**(CloudFront の OAC が本文を署名に含められないため)。次の関数で付ける。

```sh
D=https://<domain_name>
J=$(mktemp)        # クッキーの置き場(終わりに消す)
post() {           # post <パス> <JSON 本文> [<メソッド>]
  h=$(printf '%s' "$2" | openssl dgst -sha256 -hex | awk '{print $NF}')
  printf '%s' "$2" | curl -sS -i -X "${3:-POST}" "$D$1" -b "$J" -c "$J" \
    -H 'content-type: application/json' -H "x-amz-content-sha256: $h" --data-binary @-
}
printf 'パスワード(8 文字以上): '; read -rs PW; echo
NAME=smoke$$       # 12 文字以内
```

`curl -i` の出力には `Set-Cookie`(ログインの値)と、登録の応答の `recovery_code` が出る。**テスト用ユーザー専用**の手順で、端末にだけ出る。端末の履歴・画面共有・貼り付けに注意し、終わったら退会で消す。パスワードは本文を標準入力から渡すので、`curl` の引数には出ない。

1. 登録: `post /api/users "{\"name\":\"$NAME\",\"password\":\"$PW\"}"` → 201。本文の `recovery_code` は 1 度しか出ない。控えなくてよい(退会で消す)が、ログに貼らない。
2. ログイン: `post /api/login "{\"name\":\"$NAME\",\"password\":\"$PW\"}"` → 200 と `Set-Cookie: __Host-session=...; HttpOnly; Secure; SameSite=Lax`(クッキーは `$J` に入る)。500 なら下の「失敗時の切り分け」。
3. 遊び始め: `post /api/sessions ''`(空の本文。ハッシュは空の本文のもの) → 201 と `session_id`・`seed`。
4. 結果送信: `post /api/sessions/<session_id>/result "{\"record\":[...]}"` → 200 と `{score, turns}`。`record` は、その `seed` で遊んだ操作の記録(画面が送る本文を、ブラウザの開発者ツールの Network から写すのが手早い。画面側 #40 以降)。不正な記録は 422。
5. ランキング: `curl -s https://<domain_name>/api/rankings` に自分の名前と点数が出る(キャッシュがあるので最大 30 秒遅れる)。
6. 退会(本人確認のパスワードを本文で送る): `post /api/me "{\"password\":\"$PW\"}" DELETE` → 204。ランキングから消える(最大 30 秒後)。`rm -f "$J"; unset PW`。

ヘッダなしの確認(1 回だけ): `curl -i -X POST "$D/api/users" -H 'content-type: application/json' --data-binary '{"name":"x","password":"xxxxxxxx"}'` が 403 になること(ヘッダを付けると通る=上の手順 1)。**付けても通らない場合は、別の方式(Lambda 側で `AWS_IAM` を使わず別の共有の秘密を使う方式など)を相談する**。

ブロック語の確認: 手順 1 を、設定したブロック語を `name` にして行うと 400 `{"error":"name_not_allowed"}`(登録されない)。

#### (c) 関数URL を直接叩くと 403(AC-4)

```sh
curl -i "$(cd terraform/envs/prod && terraform output -raw api_function_url)health"
```

#### (d) キャッシュの挙動(AC-5)

- `curl -sI https://<domain_name>/api/rankings` を 2 回続けて、2 回目が `x-cache: Hit from cloudfront`(30 秒以内)。
- `curl -sI https://<domain_name>/api/health` を 2 回。どちらも `Miss from cloudfront`(または `Error from cloudfront`)。それ以外の `/api/*` も同じ。

#### (e) 実測

- 最大長(2000 手)の記録の再生が、Lambda のタイムアウト(30 秒)内に終わること。(b) の手順 4 を、2000 手の記録で `curl -w '%{time_total}\n' -o /dev/null -s ...` で測る(記録は人が用意する。点数は再生で決まる)。CloudWatch Logs の `REPORT` 行の Duration と Max Memory Used も見る(メモリ 512MB に収まるか)。
- 退会(記録が複数あるユーザー): 記録を 20 件ほど送ってから、(b) の手順 6 で時間を測る。最悪 10 秒強の見込みで、30 秒に収まること。503 `busy` が返ったら `Retry-After` 秒後に同じ要求を再送して続くこと。

#### (f) 署名鍵の差し替え

差し替えると、**発行済みのログインはすべて無効になる**(全員が入り直す)。反映は Lambda のキャッシュ(5 分)のぶん遅れ、最大 5 分は古い鍵のまま。

```sh
umask 077; K=$(mktemp); openssl rand -base64 32 | tr -d '\n' > "$K"
aws ssm put-parameter --name /hanare/prod/session-key --type SecureString --overwrite \
  --value "file://$K" --region <リージョン>
rm -f "$K"
```

5 分後に、古いクッキーでの要求が 401 になり、入り直せば通ること。

#### (g) ログの確認

CloudWatch Logs(保存 7 日)の `/aws/lambda/<関数名>` を見る。パスワード・復旧コード・クッキーやトークンの値・署名鍵が出ていないこと(`user_registered`、`login_succeeded` などはユーザー ID だけを出す)。

```sh
aws logs tail /aws/lambda/<関数名> --since 30m --region <リージョン>
```

#### (h) ロールバック

関数のコードを前の状態に戻すには、**前に問題がなかった時点のコミットに切り替えて、同じスクリプトを再実行する**(版を発行していないため、`aws` で版を指定して戻す方法は取らない)。

```sh
git switch --detach <前のコミット>
scripts/deploy-api.sh hanare-api
git switch main
```

戻したら、表示された「`lambda.mjs` の SHA-256」が、前回問題がなかったときに控えたものと同じか見る(esbuild の出力が決定的であることが前提。依存や Node のバージョンが変わっていて一致しないときは、表示された「デプロイするコミット」が戻したいコミットであることと、動作確認(上の (a)・(b))で代える)。`CodeSha256` は比べない。DynamoDB のデータは戻らない(ルールの版 `rule_version` を上げた後は、古い版の記録は古い版でしか再生できないので、ロールバックの前に確かめる)。

#### (i) 失敗時の切り分け

- すべての `/api/*` が 503 `not_deployed`: コードがまだ上がっていない(デプロイが失敗した)。
- `/login` だけ 500: 署名鍵が読めない。パラメータが無い・名前が違う、または `SESSION_KEY_PARAM` が未設定、実行ロールに `ssm:GetParameter` が無い。ログの `login_key_unavailable` を見る。
- ログに `name_blocklist_empty` の警告: `name_blocklist` が空。ブロック語は何も効いていない。
- 本文つきの POST だけ 403: `x-amz-content-sha256` が付いていない、または本文と一致していない。
- 500 が続く: DynamoDB の容量超過か、予約同時実行(5)の使い切り。ログを見る。
- `aws lambda wait function-updated` が止まる: 更新が失敗している。`aws lambda get-function-configuration --function-name <名> --query '[LastUpdateStatus,LastUpdateStatusReason]'` を見る。

## 自動デプロイ(GitHub Actions + OIDC。ISSUE #52)

`.github/workflows/` の 3 つのワークフローと、`terraform/modules/ci` の IAM ロールで動く。AWS のアクセスキーは作らない・置かない。ワークフローは OIDC で一時的な権限をもらうだけ。固定費はない(OIDC プロバイダーも IAM ロールも無料)。

| ワークフロー         | いつ                                                                                                        | 何をする                                                                                   | 引き受けるロール               |
| -------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------ |
| `terraform-plan.yml` | PR(`terraform/**` の変更。フォークの PR を除く)                                                             | `fmt` / `validate`(鍵なし)と `plan`。変更の概要(アドレスと動作)を PR のコメント 1 件に書く | `hanare-ci-plan`(読み取り専用) |
| `deploy-api.yml`     | main への反映(`packages/api/**`、`packages/rules/**`、`scripts/deploy-api.sh`、依存・tsconfig の更新)と手動 | `scripts/deploy-api.sh` で Lambda のコードを更新                                           | `hanare-ci-deploy-api`         |
| `deploy-web.yml`     | main への反映(`packages/web/**`、`packages/rules/**`、`scripts/deploy-web.sh`、依存・tsconfig の更新)と手動 | `scripts/deploy-web.sh` で画面を S3 へ上げ、CloudFront のキャッシュを消す                  | `hanare-ci-deploy-web`         |

### `terraform apply` を CI に任せない理由(設計書からの読み替え)

設計書の「mainに入ったら terraform apply」は採らない。`apply` を CI で動かすと、そのロールは IAM ロールやポリシーを作れる権限(実質の管理者権限)を持つことになり、リポジトリに書き込める人(や、乗っ取られたワークフロー)が AWS 全体を触れてしまう。代わりに、CI のロールは「API のコード更新」「画面の更新」「plan の読み取り」だけにし、`terraform apply` は人が手元で行う。ISSUE #52 の AC-2 は「main への反映で API のコードの更新と画面のデプロイが動く。`terraform apply` は人が手元で行う」と読み替える。

ロールを 3 つに分けたのは、1 つのワークフローが奪われても、触れる範囲が最小で済むようにするため(API のロールは画面のバケットを書けず、画面のロールは関数を更新できず、plan のロールは何も書けない)。

### ロールの権限(リソースの ARN で絞る)

| ロール                 | 許可                                                                                                                                                                                                                                 | 理由                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hanare-ci-deploy-api` | `lambda:UpdateFunctionCode`・`lambda:GetFunctionConfiguration`・`lambda:GetFunction`(関数の ARN 1 つ)                                                                                                                                | `update-function-code`、`wait function-updated`、`get-function-configuration`。設定の更新・削除・関数URL の変更はできない                                                                                                                                                                |
| `hanare-ci-deploy-web` | `s3:ListBucket`(画面用バケット)、`s3:PutObject`・`s3:DeleteObject`・`s3:AbortMultipartUpload`(そのバケットのオブジェクト)、`cloudfront:CreateInvalidation`(配信 1 つ)                                                                | `s3 sync --delete` とキャッシュ削除。`AbortMultipartUpload` は、大きいファイルの分割転送が失敗したときの後始末。バケットのポリシーや設定は変えられず、読み取りもできない                                                                                                                 |
| `hanare-ci-plan`       | state の `s3:GetObject`(state の 1 キー)と `s3:ListBucket`(tfstate バケット)。画面用バケットの設定、CloudFront、Lambda、IAM、DynamoDB、ログ、Budgets の読み取り(`Get`・`Describe`・`List` 系)を、管理しているリソースの ARN に限って | `terraform plan` が各リソースの現状を読むため。**書き込みは 1 つもない**(ワークフローは `-lock=false` で plan するので、ロックファイルへの書き込みも要らない)。リソース単位で絞れない一覧(`cloudfront:ListCachePolicies` など、`Managed-*` ポリシーを名前で引くもの)だけ `Resource: "*"` |

どのロールも、最大セッションは 1 時間。信頼ポリシーは `aud = sts.amazonaws.com` と次の `sub` の両方を固定する(`StringEquals`。ワイルドカードなし)。

- デプロイ用の 2 つ: `repo:<owner>/<repo>:environment:production`(GitHub の Environment `production` を使うジョブだけ)
- plan 用: `repo:<owner>/<repo>:pull_request`(このリポジトリの PR だけ)

`<owner>/<repo>` は変数 `github_repository`(tfvars)で渡し、データソースでは取らない。

### フォークの PR を AWS に触れさせない仕組み

- `pull_request_target` は使わない。
- 実際に守っているのは、GitHub の挙動とリポジトリの設定。フォークからの PR(承認前)には、GitHub が書き込み用のトークン・秘密・`id-token` を渡さない。リポジトリの設定「Fork pull request workflows」で、外部の共同作業者の承認を必須にし、「書き込みトークンと秘密をフォークの PR に渡さない」状態を保つ(初回設定の手順 4)。
- `sub`(`repo:<owner>/<repo>:pull_request`)は、フォークの PR を区別しない。`pull_request` の `sub` はベース(このリポジトリ)の名前で作られるため、フォークの PR でも一致しうる。`sub` はフォークを止める仕組みではない。
- `plan` ジョブの `if`(`head.repo.full_name == github.repository`)は念のための多重防御で、単独の防御ではない。フォーク側の PR は、ワークフローのファイル自体を書き換えて `if` を外せる。上の GitHub の挙動と設定が本体。
- `fmt` / `validate` は鍵も秘密も使わないので、フォークでも動く。
- plan ジョブには本番の秘密を渡さず、plan のロールは読み取り専用。仮に悪意ある PR が `external` などのコードを実行するプロバイダーを足しても、手に入るのは読み取りのロールと、秘密のない環境だけ(影響が小さい)。ただし、plan のロールは state を読める(下の「残るリスク」)。

### plan のコメント(変更の概要だけ)

PR のコメントに載せるのは、リソースのアドレスと動作(作成・更新・削除・置き換え)の一覧と件数だけ。値は一切載せない。plan の生の出力と `terraform show -json` の出力は、ファイルにだけ書き、ログにも出さない。

- 概要を作る `jq` の式は `scripts/plan-summary.jq`。`before` / `after` / 変数 / 出力には触れない。
- 検査: `scripts/plan-summary.test.sh`(サンプルの JSON から、アドレスと件数が出て、値が出ないことを確かめる。`jq` が要る)。
- 中身を見たいときは、手元で `terraform plan` を実行する。
- 秘密(`NAME_BLOCKLIST`、`BUDGET_NOTIFICATION_EMAIL`)は CI に渡さない。そのため、CI の plan では `name_blocklist` が空・通知先が空として扱われる。関数の環境変数が `update`、Budgets を Terraform で作っているなら `delete` として概要に出ることがある。これは見かけの差分で、手元(本物の値)の plan では出ない。`name_blocklist` は sensitive なので、手元の plan でも値は伏せられる。ほかの tfvars を既定値から変えている場合も、CI の plan には差分が出る。見間違えないこと。
- plan が失敗したときは、失敗の出力は載せず、足りない権限の操作名(`s3:GetBucketTagging` など)だけを載せる。

### 初回設定(人の作業。順番どおり)

AI は `terraform plan`・`apply`・`aws` を実行しない。

1. **`terraform plan` を確かめて `apply` する。** `terraform.tfvars` に `github_repository`(`owner/repo`)と `tfstate_bucket_name` を足す(`terraform.tfvars.example` を見る)。アカウントに GitHub の OIDC プロバイダー(`token.actions.githubusercontent.com`)が既にあるなら、`existing_oidc_provider_arn` にその ARN を入れる(同じ URL のものは 1 アカウントに 1 つしか作れない。空なら作る)。

   ```sh
   cd terraform/envs/prod
   terraform init -backend-config="bucket=<tfstate 用バケット名>" -backend-config="region=<リージョン>"
   terraform plan
   terraform apply
   ```

   見るもの: 追加されるのが、OIDC プロバイダー(既存を使わないとき)、IAM ロール 3 つと、そのインラインポリシーだけ。既存のリソースが変更・削除されない。`apply` のあと、出力 `ci_plan_role_arn`・`ci_deploy_api_role_arn`・`ci_deploy_web_role_arn` を控える。

2. **GitHub の Environment `production` を作り、次をすべて設定する(必須。済むまで手順 3 のロール ARN の変数を登録しない)。** リポジトリの Settings → Environments。
   - Deployment branches and tags: **Selected branches and tags** にして `main` だけを許可する。
   - Required reviewers: 承認者を入れる。
   - **Prevent self-review**(レビュワーが自分の変更を承認できない)を、設定として確認する。承認者が 1 人で自分の実行を承認するしかない場合は、この設定でデプロイが止まる。その場合の扱い(自分で承認する運用を選ぶか)は人が決め、決めた結果を確認しておく。
   - デプロイ用ロールの信頼ポリシーは、ブランチを見ない(Environment の `sub` に `ref` が入らない)。「main からだけ」「承認を経る」は、この設定だけが守っている。**設定を忘れると、書き込み権限のある人が任意のブランチから Environment を使うジョブを動かし、デプロイ用ロールを引き受けて、本番の Lambda に任意のコードを載せられる。**
   - このため、順序を守る: この手順が済む前に、ロール ARN の変数(`AWS_ROLE_DEPLOY_API_ARN`、`AWS_ROLE_DEPLOY_WEB_ARN`)を登録しない。変数が空の間はデプロイのジョブが動かないので、未設定のまま公開されることがない。
3. **リポジトリの変数(Settings → Secrets and variables → Actions → Variables)を登録する。** 秘密ではないが、リポジトリには書かない。Environment の変数ではなく、**リポジトリの変数**にする(ジョブの `if` が読むため)。

   | 名前                         | 値                                          |
   | ---------------------------- | ------------------------------------------- |
   | `AWS_REGION`                 | リージョン                                  |
   | `AWS_ROLE_PLAN_ARN`          | 出力 `ci_plan_role_arn`                     |
   | `AWS_ROLE_DEPLOY_API_ARN`    | 出力 `ci_deploy_api_role_arn`               |
   | `AWS_ROLE_DEPLOY_WEB_ARN`    | 出力 `ci_deploy_web_role_arn`               |
   | `TFSTATE_BUCKET`             | tfstate 用バケット名                        |
   | `WEB_BUCKET`                 | 画面用バケット名(出力 `bucket_name`)        |
   | `CLOUDFRONT_DISTRIBUTION_ID` | 出力 `distribution_id`                      |
   | `API_FUNCTION_NAME`          | 出力 `api_function_name`(既定 `hanare-api`) |
   | `SITE_URL`                   | `https://<出力 domain_name>`                |

   ロールの ARN の変数が空の間は、該当のジョブは動かない(初回設定の前に PR を出しても赤くならない)。そのかわり、設定を忘れると静かに飛ばされるので、手順 6 で動作を確かめる。

   **Secrets は登録しない**(`NAME_BLOCKLIST`、`BUDGET_NOTIFICATION_EMAIL` も)。PR で動く plan ジョブに本番の秘密を渡さないため。その結果の見かけの差分は、「plan のコメント(変更の概要だけ)」の節のとおり。

4. **フォークの PR の設定を確かめる(必須)。** Settings → Actions → General → 「Fork pull request workflows from outside collaborators」を、**外部の共同作業者の承認を必須**にする(「Require approval for all outside collaborators」など、いちばん厳しいもの)。さらに「Send write tokens to workflows from fork pull requests」と「Send secrets and variables to workflows from fork pull requests」が**オフ**(書き込みトークンと秘密をフォークの PR に渡さない)であることを確かめる。リポジトリが公開なので、`sub` ではフォークを止められず、この設定が本体になる。
5. **ブランチ保護を確かめる。** `main` の必須チェックは `verify` のまま(新しいワークフローは必須にしない)。`main` への直接 push を禁止し、PR 経由だけにする。自動マージ(`automerge.yml`)は、`.github/`、`terraform/`、`scripts/deploy-*.sh`、`scripts/plan-summary*` の PR を、保護対象として対象外にする(これらの PR は人が手でマージする)。
6. **動作を確かめる。**
   - `terraform/` に小さな変更(コメントだけ)を入れた PR を出し、`terraform-plan` が緑で、PR に `terraform plan` のコメントが 1 件付くこと(中身は変更の概要だけで、値が載っていないこと)。更新(push)してもコメントは増えず、書き換わること。差分なしなら「差分なし」。
   - `packages/api/` か `packages/web/` を変える PR を main に入れ、`deploy-api` / `deploy-web` が承認待ちになり、承認すると完了すること。API は `deploy-api.sh` の表示(版・最終更新・ハンドラ・更新の状態 `Successful`)、画面は `https://<domain_name>/` の更新(キャッシュ削除は数分かかることがある)を見る。
   - Actions の画面で、ジョブのログにアクセスキー・パスワード・ブロック語が出ていないこと。plan の出力が、ログにも出ていないこと。
   - フォーク(別アカウント)から PR を出すと、承認待ちになり、承認前は何も動かないこと(できれば)。
7. 手動の `scripts/deploy-api.sh`・`scripts/deploy-web.sh` は引き続き使える(上の「デプロイ」)。CI が使えないときの代わりと、ロールバック(前のコミットで再実行)に。手動実行(`workflow_dispatch`)も、Actions の画面から `main` を選んで動かせる。

### 同時実行と変更の検知

- デプロイは `concurrency`(`deploy-api`、`deploy-web`)で直列にする。動いているデプロイは止めず(`cancel-in-progress: false`)、次のものは待つ。
- `packages/rules/**` は API にも画面にも束ねられるので、どちらも動く。ドキュメントだけの変更では動かない。
- デプロイのジョブは `if: github.ref == 'refs/heads/main'` でも守る(Environment の設定と二重)。

### ロールを失効させる

通常は、リポジトリの変数(`AWS_ROLE_*_ARN`)を消せば、ジョブは動かなくなる。完全に失効させるには、`terraform/envs/prod/main.tf` から `module "ci"` を消して、人が `terraform plan` → `apply` する(ロールと、作った OIDC プロバイダーが消える。既存のプロバイダーを使っていたなら、そのまま残る)。急ぐときは、IAM のコンソールでロールの信頼ポリシーを空にするか、ロールを削除してから、あとで Terraform と揃える。

### 権限が足りないとき(切り分け)

- `plan` が `AccessDenied` で止まる: コメントの「権限が足りない操作」に、足りない操作名(例: `s3:GetBucketTagging`)が出る。`terraform/modules/ci/main.tf` の `data "aws_iam_policy_document" "plan"` の該当のリソースに足す(読み取り系だけ。書き込みは足さない)。ロールの権限は、provider の動作から見積もったもので、実機で通したものではない。provider のバージョンを上げたあとに増えることがある。
- `Not authorized to perform sts:AssumeRoleWithWebIdentity`: 信頼ポリシーの `sub` と合っていない。plan は PR のジョブ(`repo:<owner>/<repo>:pull_request`)、デプロイは Environment `production` を使うジョブ(`repo:<owner>/<repo>:environment:production`)。`github_repository` の綴り、Environment の名前(`deploy_environment`)、デプロイのジョブが `environment: production` を持つことを確かめる。OIDC プロバイダーが無い・別アカウントのときも同じエラー。
- デプロイが承認待ちのまま進まない: Environment `production` の Required reviewers の承認が要る。「Deployment branches」が `main` だけでないと、`main` 以外からは Environment に入れずに拒否される。
- `Credentials could not be loaded` / ロールを引き受けられない: リポジトリの変数が空・綴り違い。`AWS_REGION` と各 `AWS_ROLE_*_ARN`。ワークフローの `permissions` に `id-token: write` があることも。
- `deploy-api` が `AccessDenied`: `lambda:UpdateFunctionCode` などの対象が関数の ARN 1 つに限られているため、`API_FUNCTION_NAME` が Terraform の関数名と違うと拒否される。
- `deploy-web` が `AccessDenied`: `WEB_BUCKET`・`CLOUDFRONT_DISTRIBUTION_ID` が Terraform の出力と同じか。

### 残るリスク

- plan ロールは tfstate を読む。state には Lambda の環境変数(`NAME_BLOCKLIST` を含む)と、通知先のメールが平文で入る。このロールを引き受けられるのは、このリポジトリの PR のジョブ(書き込み権限のある人が出す PR)に限られる。書き込み権限のある人の PR は、ワークフローや Terraform を書き換えて、このロールで state を読める。書き込み権限は持ち主だけに保つ。plan のコメントに値を載せない・plan ジョブに秘密を渡さない対策は、うっかりの漏れを防ぐもので、書き込み権限者の悪意までは防げない。
- デプロイ用ロールの信頼ポリシーは、ブランチを見ない(Environment の `sub` に `ref` が入らないため)。`main` だけという制限と承認は、Environment の設定(初回設定の手順 2。必須)に依る。設定を外す・忘れると、書き込み権限者が任意のブランチから本番の Lambda に任意のコードを載せられる。`job_workflow_ref` の追加条件は、実機で確かめられないため入れていない。
- 自動マージは `terraform/` と `scripts/deploy-*.sh` の PR を対象外にする。これらを変える PR は人が手でマージする。
- デプロイのジョブは、ビルド(依存パッケージのコードを動かす)の間も AWS の一時認証情報を持つ。依存のインストールは認証の前に済ませるが、ビルドは持ったまま動く。ロールを最小にしてあるのは、このため。
