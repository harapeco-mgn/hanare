// アカウントの覆いの「閉じてよいか」と「Tab をどこへ送るか」の判断。DOM には触れない。

/**
 * 閉じてよいか。通信中は閉じない(登録の復旧コードが、見られないまま失われるのを防ぐ)。
 * 復旧コードの表示中も閉じない(「控えました」を押すまで)。
 */
export function canClose(state: { busy: boolean; view: string }): boolean {
  return !state.busy && state.view !== "code";
}

/**
 * Tab を覆いの中で巡回させるための行き先。
 * 先頭で Shift+Tab なら末尾へ、末尾で Tab なら先頭へ。覆いの外にいるときは中へ戻す。
 * ブラウザに任せてよいときは null。
 */
export function trapTarget(current: number, length: number, backwards: boolean): number | null {
  if (length <= 0) return null;
  if (current < 0 || current >= length) return backwards ? length - 1 : 0;
  if (backwards && current === 0) return length - 1;
  if (!backwards && current === length - 1) return 0;
  return null;
}
