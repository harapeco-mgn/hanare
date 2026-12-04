import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "coverage/**", "docs/prototype/**"] },
  ...tseslint.configs.recommended,
  {
    // ルールの関数は「状態 + 操作 + 乱数 → 次の状態」の純粋関数。非決定的なものを持ち込ませない。
    files: ["packages/rules/src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...[
          "window",
          "document",
          "fetch",
          "localStorage",
          "setTimeout",
          "setInterval",
          "process",
        ].map((name) => ({ name, message: "rules は画面・通信・時刻・環境に依存させない" })),
      ],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "乱数は種から作って外から渡す" },
        { object: "Date", property: "now", message: "時刻に依存させない" },
        { object: "performance", property: "now", message: "時刻に依存させない" },
        { object: "crypto", property: "randomUUID", message: "乱数は種から作って外から渡す" },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date']", message: "時刻に依存させない" },
      ],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*", "fs", "path", "crypto", "http", "https"],
              message: "rules は依存ゼロ",
            },
          ],
        },
      ],
    },
  },
);
