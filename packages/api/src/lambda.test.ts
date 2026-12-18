import { RULE_VERSION } from "@hanare/rules";
import { describe, expect, it } from "vitest";
import { handler, stripApiPrefix } from "./lambda";

// Lambda 関数URL(ペイロード 2.0)の最小のイベント
const event = (path: string, method = "GET") => ({
  version: "2.0",
  routeKey: "$default",
  rawPath: path,
  rawQueryString: "",
  headers: { host: "example.lambda-url.ap-northeast-1.on.aws" },
  requestContext: {
    accountId: "anonymous",
    apiId: "example",
    domainName: "example.lambda-url.ap-northeast-1.on.aws",
    domainPrefix: "example",
    http: { method, path, protocol: "HTTP/1.1", sourceIp: "127.0.0.1", userAgent: "test" },
    requestId: "id",
    routeKey: "$default",
    stage: "$default",
    time: "01/Jan/2026:00:00:00 +0000",
    timeEpoch: 0,
  },
  isBase64Encoded: false,
});

describe("Lambda 関数URL のハンドラ", () => {
  it("/health が関数URL のイベントで応答する", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = (await handler(event("/health") as any)) as { statusCode: number; body: string };
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true, ruleVersion: RULE_VERSION });
  });

  it("CloudFront の /api/health は接頭辞を外して /health に届く", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = (await handler(event("/api/health") as any)) as {
      statusCode: number;
      body: string;
    };
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true, ruleVersion: RULE_VERSION });
  });
});

describe("stripApiPrefix", () => {
  it.each([
    ["/api/sessions", "/sessions"],
    ["/api/rankings", "/rankings"],
    ["/api", "/"],
    ["/api/", "/"],
    ["/apix/sessions", "/apix/sessions"],
    ["/sessions", "/sessions"],
    ["/api/api/sessions", "/api/sessions"],
  ])("%s -> %s", (input, expected) => {
    expect(stripApiPrefix(input)).toBe(expected);
  });
});
