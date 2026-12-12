// @types/node を入れずに(新規依存なし)、デプロイスクリプトのテストが使う分だけ型を宣言する。
declare module "node:child_process" {
  export function spawnSync(
    command: string,
    args: string[],
    options: { env: Record<string, string>; encoding: "utf8" },
  ): { status: number | null; stdout: string; stderr: string };
}
declare module "node:fs" {
  export function copyFileSync(src: string, dest: string): void;
  export function mkdirSync(path: string, options?: { recursive: boolean }): void;
  export function chmodSync(path: string, mode: number): void;
  export function existsSync(path: string): boolean;
  export function mkdtempSync(prefix: string): string;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readFileSync(path: string): Uint8Array;
  export function rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
