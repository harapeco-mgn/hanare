import { handle } from "@hono/aws-lambda";
import { createApp } from "./app";

// Lambda 関数URL 向けの入口。esbuild でこのファイルを 1 ファイルにまとめて上げる。
//
// CloudFront の `/api/*` はパスをそのままオリジン(関数URL)へ渡す。アプリのルートは接頭辞なし
// (`/sessions`、`/rankings` など)なので、ここで先頭の `/api` を外してから Hono に渡す。
// CloudFront Function で外さないのは、構成要素を増やさず、手元のテストで確かめられるため。
// 接頭辞がない経路(`/api` 以外)は変えずに渡す(アプリが 404 を返す)。
export const API_PREFIX = "/api";

export function stripApiPrefix(rawPath: string): string {
  if (rawPath === API_PREFIX) return "/";
  if (rawPath.startsWith(`${API_PREFIX}/`)) return rawPath.slice(API_PREFIX.length);
  return rawPath;
}

const inner = handle(createApp());

export const handler: typeof inner = (event, context) =>
  inner("rawPath" in event ? { ...event, rawPath: stripApiPrefix(event.rawPath) } : event, context);
