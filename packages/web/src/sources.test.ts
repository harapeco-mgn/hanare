import { describe, expect, it } from "vitest";

// 非テストのソースを走査する(画面が守る約束の機械的な確認)。
const raw = import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true });
const sources = Object.entries(raw as Record<string, string>).filter(
  ([path]) => !path.endsWith(".test.ts"),
);
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("ソースの走査", () => {
  it("走査の対象が空でない(走査が空振りしていない)", () => {
    const names = sources.map(([path]) => path);
    expect(names).toContain("./seed.ts");
    expect(names).toContain("./dom/main.ts");
    expect(names.length).toBeGreaterThanOrEqual(10);
  });

  it("乱数を呼ぶのは seed.ts だけ", () => {
    const users = sources
      .filter(([, text]) => /Math\s*\.\s*random/.test(withoutComments(text)))
      .map(([path]) => path);
    expect(users).toEqual(["./seed.ts"]);
  });

  it("時刻を直接読まない(時計は外から数字で渡す。壁時計は dom/clock.ts だけ)", () => {
    const readers = sources
      .filter(([, text]) => /Date\s*\.\s*now/.test(withoutComments(text)))
      .map(([path]) => path);
    expect(readers).toEqual(["./dom/clock.ts"]);
    for (const [path, text] of sources) {
      const code = withoutComments(text);
      expect(code, path).not.toMatch(/performance\s*\.\s*now/);
      expect(code, path).not.toMatch(/new\s+Date\s*\(/);
    }
  });

  it("画面は隣を判定しない(neighborsOf を取り込まない)", () => {
    for (const [path, text] of sources) expect(text, path).not.toContain("neighborsOf");
  });

  it("URL 由来の値を HTML として差し込まず、種と記録をログに出さない", () => {
    for (const [path, text] of sources) {
      const code = withoutComments(text);
      expect(code, path).not.toMatch(
        /innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write/,
      );
      expect(code, path).not.toMatch(/console\s*\./);
      expect(code, path).not.toMatch(/\beval\s*\(/);
    }
  });

  it("保存先(localStorage)に触れるのは dom/ だけで、値をログに出さない", () => {
    const users = sources
      .filter(([, text]) => /localStorage/.test(withoutComments(text)))
      .map(([path]) => path);
    expect(users).toEqual(["./dom/storage.ts"]);
    expect(sources.map(([p]) => p)).toContain("./best.ts");
  });

  it("sessionStorage・IndexedDB・クッキーの読み書きには触れない(パスワードと復旧コードを残さない)", () => {
    for (const [path, text] of sources) {
      expect(withoutComments(text), path).not.toMatch(
        /sessionStorage|indexedDB|document\s*\.\s*cookie|caches\s*\./,
      );
    }
    expect(sources.map(([p]) => p)).toContain("./dom/account.ts");
  });

  it("dom/ 以外は window・document に触れない", () => {
    for (const [path, text] of sources) {
      if (path.startsWith("./dom/")) continue;
      expect(withoutComments(text), path).not.toMatch(/\b(window|document)\b/);
    }
  });

  it("配置は区画の数と温室の番号を rules から取り、自分で定義しない", () => {
    const layout = sources.find(([p]) => p === "./layout.ts")?.[1] ?? "";
    expect(layout).toMatch(/from "@hanare\/rules"/);
    expect(layout).not.toMatch(/(const|let)\s+(SLOT_COUNT|GREENHOUSE)\b/);
  });
});

const html = (
  import.meta.glob("../index.html", { query: "?raw", import: "default", eager: true }) as Record<
    string,
    string
  >
)["../index.html"];

describe("index.html の走査", () => {
  it("存在し、避ける言葉を含まない", () => {
    expect(html).toBeTruthy();
    for (const word of ["隣", "水", "しずく"]) expect(html).not.toContain(word);
  });

  it("「はじめる」「もう一度」は実際の button で、結果とタイトルは固定の覆い", () => {
    expect(html).toMatch(/<button id="start" type="button"/);
    expect(html).toMatch(/<button id="again" type="button"/);
    expect(html).toMatch(/\.overlay \{[^}]*position: fixed/);
    expect(html).toMatch(/id="result"[^>]*role="status"/);
    expect(html).toMatch(/<ruby>[\s\S]*<rt id="title-ruby">/);
  });

  it("「Xに投稿」は button で、もう一度の次(Tab 順)。専用の色を足さない", () => {
    expect(html).toMatch(/id="again"[\s\S]*<button id="share" type="button"[^>]*hidden/);
    expect(html).not.toMatch(/#share\s*\{/);
    expect(html).toMatch(/#actions \{[^}]*flex-wrap: wrap/);
    expect(html).toMatch(/#actions button \{[^}]*min-width: 44px/);
    expect(html).toMatch(/button \{[^}]*color: #2b2a35/);
  });

  it("ボタンの文字色は背景色と別の、明示した色(白い覆いの中で白地に白にならない)", () => {
    const rule = (html ?? "").match(/(?:^|\s)button \{([^}]*)\}/)?.[1] ?? "";
    const color = rule.match(/(?:^|[;\s])color:\s*([^;\s]+)/)?.[1];
    const background = rule.match(/background:\s*([^;\s]+)/)?.[1];
    expect(color).toBeTruthy();
    expect(background).toBeTruthy();
    expect(color).not.toBe("inherit");
    expect(color?.toLowerCase()).not.toBe(background?.toLowerCase());
  });
});

describe("音(BGM)の走査", () => {
  const body = (path: string): string => sources.find(([p]) => p === path)?.[1] ?? "";
  const code = (path: string): string => withoutComments(body(path));

  it("音の新規ファイルが走査の対象に入っている(空振り防止)", () => {
    const names = sources.map(([p]) => p);
    for (const n of ["./bgm.ts", "./bgmPlayer.ts", "./mute.ts", "./dom/audio.ts"])
      expect(names).toContain(n);
  });

  it("AudioContext・visibilitychange・document.hidden は dom/ の中だけ", () => {
    for (const [path, text] of sources) {
      if (path.startsWith("./dom/")) continue;
      expect(withoutComments(text), path).not.toMatch(
        /AudioContext|visibilitychange|\.hidden\b.*document|document\s*\.\s*hidden/,
      );
    }
    expect(code("./dom/audio.ts")).toMatch(/AudioContext/);
    expect(code("./dom/main.ts")).toMatch(/visibilitychange/);
  });

  it("音色は三角波と正弦波だけで、ノイズ・バッファ・フィルター・周波数の滑りは使わない", () => {
    for (const path of ["./bgm.ts", "./bgmPlayer.ts", "./dom/audio.ts"]) {
      expect(code(path), path).not.toMatch(
        /createBuffer|createBiquadFilter|BufferSource|"square"|"sawtooth"|exponentialRamp|setTargetAtTime/,
      );
    }
    expect(code("./bgmPlayer.ts")).not.toMatch(/frequency\s*\.\s*(linear|exponential|setTarget)/);
    expect(code("./bgm.ts")).toMatch(/"triangle"/);
    expect(code("./bgm.ts")).toMatch(/"sine"/);
  });

  it("「はじめる」の処理は、ゲームの開始が先で、音はあと", () => {
    const main = code("./dom/main.ts");
    const handler = main.match(
      /startButton\.addEventListener\("click", \(\) => \{([\s\S]*?)\n\}\);/,
    )?.[1];
    expect(handler).toBeTruthy();
    const start = (handler ?? "").indexOf("game.start()");
    const sound = (handler ?? "").indexOf("bgm.unlock()");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(sound).toBeGreaterThan(start);
    expect((handler ?? "").indexOf("bgm.startRun()")).toBeGreaterThan(sound);
  });

  it("順序の確認は、逆にすると落ちる(変異)", () => {
    const swapped = `startButton.addEventListener("click", () => {\n  bgm.unlock();\n  game.start();\n});`;
    const handler =
      swapped.match(/startButton\.addEventListener\("click", \(\) => \{([\s\S]*?)\n\}\);/)?.[1] ??
      "";
    expect(handler.indexOf("bgm.unlock()")).toBeLessThan(handler.indexOf("game.start()"));
  });

  it("「もう一度」でも鳴らし直し、終わりで止め、画面が裏に回ったら知らせる(1 回ずつ登録)", () => {
    const main = code("./dom/main.ts");
    const again =
      main.match(/againButton\.addEventListener\("click", \(\) => \{([\s\S]*?)\n\}\);/)?.[1] ?? "";
    expect(again).toMatch(/bgm\.unlock\(\)/);
    expect(again).toMatch(/bgm\.startRun\(\)/);
    expect(main).toMatch(/bgm\.stopRun\(/);
    expect(main.match(/visibilitychange/g)?.length).toBe(1);
    expect(main.match(/bgm\.setHidden\(/g)?.length).toBe(1);
  });
});

describe("音のボタン(index.html)", () => {
  const h = html ?? "";

  it("button が 3 か所。タイトルは「はじめる」の次、プレイ中は「待たせる」の次、結果は「Xに投稿」の次", () => {
    expect(h).toMatch(/id="start"[^>]*><\/button>\s*<button id="mute-title"[^>]*type="button"/);
    expect(h).toMatch(/id="wait"[^>]*><\/button>\s*<button id="mute-bar"[^>]*type="button"/);
    expect(h).toMatch(/id="share"[^>]*><\/button>\s*<button id="mute-result"[^>]*type="button"/);
    expect(h.match(/<button id="mute-/g)?.length).toBe(3);
  });

  it("専用の色を足さず、押す面は 44px 以上(button の min-height が効く)", () => {
    expect(h).not.toMatch(/#mute|\.mute\s*\{/);
    expect(h).toMatch(/(?:^|\s)button \{[^}]*min-height: 44px/);
    expect(h).toMatch(/button \{[^}]*color: #2b2a35/);
  });

  it("音のボタンの aria-pressed を 3 か所とも同じ値にする処理が main.ts にある", () => {
    const main = withoutComments(sources.find(([p]) => p === "./dom/main.ts")?.[1] ?? "");
    expect(main).toMatch(/mute-title/);
    expect(main).toMatch(/mute-bar/);
    expect(main).toMatch(/mute-result/);
    expect(main).toMatch(/aria-pressed/);
    expect(main).toMatch(/muteButtonView\(muted, texts\)/);
  });
});
