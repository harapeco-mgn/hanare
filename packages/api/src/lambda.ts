import { handle } from "@hono/aws-lambda";
import { createApp } from "./app";

// Lambda 関数URL 向けの入口。esbuild でこのファイルを 1 ファイルにまとめて上げる。
export const handler = handle(createApp());
