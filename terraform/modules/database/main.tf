terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

# テーブル名・GSI 名・キー・容量は packages/api/src/db/config.ts と必ず揃える。
# 容量はプロビジョンド(固定)。常時無料枠(25 RCU / 25 WCU)をテーブルと GSI で分け合う。
# オンデマンドにも、オートスケールにもしない(無料枠を超えて課金されないため)。
# PITR(継続バックアップ)は有料なので付けない。暗号化は既定(AWS 所有キー)で無料。

# --- sessions: 遊び始めに発行する種。24 時間で消える ---
resource "aws_dynamodb_table" "sessions" {
  name                        = "hanare-sessions"
  billing_mode                = "PROVISIONED"
  read_capacity               = var.capacity.sessions.rcu
  write_capacity              = var.capacity.sessions.wcu
  hash_key                    = "session_id"
  deletion_protection_enabled = var.deletion_protection
  tags                        = var.tags

  attribute {
    name = "session_id"
    type = "S"
  }

  # 期限は expires_at(UNIX 秒)。削除は遅れることがあるので、アプリ側でも期限を見ている。
  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }
}

# --- scores: 提出された記録。ランキングは GSI で引く ---
resource "aws_dynamodb_table" "scores" {
  name                        = "hanare-scores"
  billing_mode                = "PROVISIONED"
  read_capacity               = var.capacity.scores.rcu
  write_capacity              = var.capacity.scores.wcu
  hash_key                    = "session_id"
  deletion_protection_enabled = var.deletion_protection
  tags                        = var.tags

  attribute {
    name = "session_id"
    type = "S"
  }
  attribute {
    name = "board"
    type = "S"
  }
  attribute {
    name = "rank_key"
    type = "S"
  }

  # ランキング(board ごとに rank_key の降順で読む)。
  # 射影に必要な属性: session_id, board, rank_key, user_id, name_key, score, turns, created_at。
  #   session_id(元テーブルの主キー)、board と rank_key(この索引のキー)は、INCLUDE でも必ず射影される。
  #   残りの 5 つをここに並べる。外すと、ランキングの表示名が引けなくなり、退会(user_id で絞って消す)も静かに壊れる。
  #   log(再生用の記録)は大きいので射影しない。
  global_secondary_index {
    name               = "ranking"
    hash_key           = "board"
    range_key          = "rank_key"
    projection_type    = "INCLUDE"
    non_key_attributes = ["user_id", "name_key", "score", "turns", "created_at"]
    read_capacity      = var.capacity.scores_ranking_index.rcu
    write_capacity     = var.capacity.scores_ranking_index.wcu
  }
}

# --- users: 名前とパスワードのハッシュ。主キーは正規化した名前(name_key) ---
# user_id の索引は作らない(退会は、ランキング GSI を Query して user_id で絞る)。
resource "aws_dynamodb_table" "users" {
  name                        = "hanare-users"
  billing_mode                = "PROVISIONED"
  read_capacity               = var.capacity.users.rcu
  write_capacity              = var.capacity.users.wcu
  hash_key                    = "name_key"
  deletion_protection_enabled = var.deletion_protection
  tags                        = var.tags

  attribute {
    name = "name_key"
    type = "S"
  }
}
