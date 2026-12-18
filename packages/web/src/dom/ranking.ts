import { trapTarget } from "../accountOverlay";
import type { Account } from "../account";
import { RankingBoard, isSelf, rowText, stateNote, type RankingState } from "../ranking";
import { rankingTexts } from "../rankingTexts";

// ランキングの覆いの DOM への配線だけ。判断は RankingBoard などに任せる。
// 取得するのは覆いを開いたときだけ(遊びの途中では通信しない)。失敗しても遊びは続けられる。
// 文字は textContent だけで入れる。

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`要素がありません: ${id}`);
  return found as T;
}

export function initRanking(board: RankingBoard, account: Account): void {
  const overlay = el("ranking");
  const note = el("ranking-note");
  const list = el("ranking-list");
  const reload = el<HTMLButtonElement>("ranking-reload");
  const close = el<HTMLButtonElement>("ranking-close");
  const openers = [...document.querySelectorAll<HTMLButtonElement>(".ranking-open")];
  let opener: HTMLElement | null = null;

  for (const node of overlay.querySelectorAll<HTMLElement>("[data-text]")) {
    const value = (rankingTexts as Record<string, unknown>)[node.dataset["text"] ?? ""];
    if (typeof value === "string") node.textContent = value;
  }
  for (const b of openers) b.textContent = rankingTexts.open;

  function draw(state: RankingState): void {
    const text = stateNote(state);
    note.textContent = text ?? "";
    note.hidden = text === null;
    list.replaceChildren();
    if (state.kind === "rows") {
      const me = account.user?.displayName ?? null;
      for (const row of state.rows) {
        const t = rowText(row);
        const li = document.createElement("li");
        const parts: [string, string][] = [
          ["rank", t.rank],
          ["name", t.name],
          ["score", t.score],
        ];
        for (const [cls, value] of parts) {
          const span = document.createElement("span");
          span.className = cls;
          span.textContent = value;
          li.append(span);
        }
        if (isSelf(row, me)) li.className = "self";
        list.append(li);
      }
    }
    const disable = state.kind === "loading" || !board.ready;
    // 押した更新ボタンが無効になるとフォーカスが消えるので、閉じるボタンへ移す。
    if (disable && document.activeElement === reload) close.focus();
    reload.disabled = disable;
  }

  async function load(): Promise<void> {
    const pending = board.load();
    draw(board.state);
    const state = await pending;
    // 閉じている間に届いた応答では描かない(開いたときに board.state で描き直す)。
    if (!overlay.hidden) draw(state);
  }

  function open(): void {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    overlay.hidden = false;
    close.focus();
    void load();
  }

  function shut(): void {
    overlay.hidden = true;
    opener?.focus();
  }

  // 間隔が空くまでの更新ボタンの有効化は、1 秒ごとの確認で足りる(通信はしない)。
  setInterval(() => {
    if (!overlay.hidden && reload.disabled && board.state.kind !== "loading") {
      reload.disabled = !board.ready;
    }
  }, 1_000);

  for (const b of openers) b.addEventListener("click", open);
  reload.addEventListener("click", () => void load());
  close.addEventListener("click", shut);
  document.addEventListener("keydown", (e) => {
    if (overlay.hidden) return;
    if (e.key === "Escape") {
      shut();
      return;
    }
    if (e.key !== "Tab") return;
    const focusable = [...overlay.querySelectorAll<HTMLElement>("button")].filter(
      (n) => !(n instanceof HTMLButtonElement && n.disabled),
    );
    const target = trapTarget(
      focusable.indexOf(document.activeElement as HTMLElement),
      focusable.length,
      e.shiftKey,
    );
    if (target !== null) {
      e.preventDefault();
      focusable[target]?.focus();
    }
  });
}
