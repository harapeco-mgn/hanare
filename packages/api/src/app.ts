import { RULE_VERSION } from "@hanare/rules";
import { Hono } from "hono";

export function createApp(): Hono {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true, ruleVersion: RULE_VERSION }));
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  return app;
}
