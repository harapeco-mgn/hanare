# 値は packages/api/src/db/config.ts の CAPACITY と同じ(RCU 25 / WCU 23 の合計)。
# 変えるときは config.ts も同時に変える。合計が常時無料枠(25 / 25)を超えると plan の時点で止まる。
variable "capacity" {
  type = object({
    sessions             = object({ rcu = number, wcu = number })
    scores               = object({ rcu = number, wcu = number })
    scores_ranking_index = object({ rcu = number, wcu = number })
    users                = object({ rcu = number, wcu = number })
  })
  default = {
    sessions             = { rcu = 8, wcu = 8 }
    scores               = { rcu = 4, wcu = 5 }
    scores_ranking_index = { rcu = 8, wcu = 5 }
    users                = { rcu = 5, wcu = 5 }
  }
  description = "テーブルと GSI の容量。合計は常時無料枠(25 RCU / 25 WCU)以内"

  validation {
    condition = (
      var.capacity.sessions.rcu + var.capacity.scores.rcu +
      var.capacity.scores_ranking_index.rcu + var.capacity.users.rcu <= 25
    )
    error_message = "RCU の合計が 25(常時無料枠)を超えています。"
  }

  validation {
    condition = (
      var.capacity.sessions.wcu + var.capacity.scores.wcu +
      var.capacity.scores_ranking_index.wcu + var.capacity.users.wcu <= 25
    )
    error_message = "WCU の合計が 25(常時無料枠)を超えています。"
  }
}

variable "deletion_protection" {
  type        = bool
  default     = true
  description = "テーブルの削除保護。消すときは先に false にして apply する"
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "全リソースに付けるタグ"
}
