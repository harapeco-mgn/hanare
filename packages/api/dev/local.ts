import { serve } from "@hono/node-server";
import { createApp } from "../src/app";

// 手元で動かす入口(`pnpm --filter @hanare/api dev`)。DynamoDB Local との接続は #30 で足す。
const port = Number(process.env["PORT"] ?? 8787);
serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`api: http://localhost:${info.port}`);
});
