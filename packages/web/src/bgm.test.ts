import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  BASS,
  BPM,
  LOOP_BEATS,
  LOOP_SEC,
  MASTER_GAIN_DEFAULT,
  MASTER_GAIN_MAX,
  MELODY,
  bgmPlan,
  midiToHz,
  notesInWindow,
} from "./bgm";

describe("曲のデータ", () => {
  it("16 拍、76 BPM、ループは 8〜20 秒", () => {
    expect(LOOP_BEATS).toBe(16);
    expect(BPM).toBe(76);
    expect(LOOP_SEC).toBeGreaterThanOrEqual(8);
    expect(LOOP_SEC).toBeLessThanOrEqual(20);
    expect(LOOP_SEC).toBeCloseTo(12.6316, 3);
  });

  it("全部の音が C の 5 音で、音域に収まる", () => {
    expect(MELODY.length).toBeGreaterThan(0);
    expect(BASS.length).toBeGreaterThan(0);
    for (const n of [...MELODY, ...BASS]) expect([0, 2, 4, 7, 9]).toContain(n.midi % 12);
    for (const n of MELODY) {
      expect(n.midi).toBeGreaterThanOrEqual(60);
      expect(n.midi).toBeLessThanOrEqual(72);
    }
    for (const n of BASS) {
      expect(n.midi).toBeGreaterThanOrEqual(43);
      expect(n.midi).toBeLessThanOrEqual(52);
    }
  });

  it("音はループの中に収まり、旋律どうしは重ならない", () => {
    for (const n of [...MELODY, ...BASS]) {
      expect(n.beat).toBeGreaterThanOrEqual(0);
      expect(n.beat + n.len).toBeLessThanOrEqual(16);
    }
    for (let i = 1; i < MELODY.length; i++) {
      const prev = MELODY[i - 1]!;
      expect(MELODY[i]!.beat).toBeGreaterThanOrEqual(prev.beat + prev.len);
    }
  });

  it("旋律に 3 拍以上の休みがあり、隣り合う音の音程差は 7 半音以下", () => {
    let longest = 0;
    for (let i = 0; i < MELODY.length; i++) {
      const cur = MELODY[i]!;
      const nextBeat = i + 1 < MELODY.length ? MELODY[i + 1]!.beat : LOOP_BEATS;
      longest = Math.max(longest, nextBeat - (cur.beat + cur.len));
      if (i > 0) expect(Math.abs(cur.midi - MELODY[i - 1]!.midi)).toBeLessThanOrEqual(7);
    }
    // 先頭(0 拍)から始まるので、ループ末尾の休みがそのまま最長になる
    expect(longest).toBeGreaterThanOrEqual(3);
  });

  it("使う音色は三角波と正弦波だけ。1 声 0.5 以下、同時のピーク合計は 1.0 以下", () => {
    const loop = notesInWindow(0, LOOP_SEC);
    expect(loop.length).toBe(MELODY.length + BASS.length);
    const waves = new Set(loop.map((n) => n.wave));
    expect([...waves].sort()).toEqual(["sine", "triangle"]);
    for (const n of loop) {
      expect(n.peak).toBeGreaterThan(0);
      expect(n.peak).toBeLessThanOrEqual(0.5);
    }
    for (let t = 0; t < LOOP_SEC; t += 0.01) {
      let sum = 0;
      for (const n of loop) if (n.startSec <= t && t < n.startSec + n.durSec) sum += n.peak;
      expect(sum).toBeLessThanOrEqual(1.0);
    }
  });

  it("旋律は三角波、低音は正弦波", () => {
    const loop = notesInWindow(0, LOOP_SEC);
    expect(loop.filter((n) => n.wave === "triangle").length).toBe(MELODY.length);
    expect(loop.filter((n) => n.wave === "sine").length).toBe(BASS.length);
  });
});

describe("notesInWindow", () => {
  it("最初の音は 0 秒、2 周目は、ちょうどループ秒数だけ後", () => {
    const first = notesInWindow(0, 1)[0]!;
    expect(first.startSec).toBe(0);
    const second = notesInWindow(LOOP_SEC, LOOP_SEC + 1)[0]!;
    expect(second.startSec).toBe(LOOP_SEC);
    expect(second.startSec - first.startSec).toBe(LOOP_SEC);
  });

  it("半開区間: 始まりは含み、終わりは含まない", () => {
    expect(notesInWindow(0, 0)).toEqual([]);
    expect(notesInWindow(0, Number.MIN_VALUE).length).toBeGreaterThan(0);
    expect(notesInWindow(1e-9, LOOP_SEC / 4).every((n) => n.startSec >= 1e-9)).toBe(true);
  });

  it("窓の幅は 3600 秒ちょうどまで通常、超えると空", () => {
    expect(notesInWindow(0, 3600).length).toBeGreaterThan(0);
    expect(notesInWindow(100, 3700).length).toBeGreaterThan(0);
    expect(notesInWindow(0, 3600.001)).toEqual([]);
    expect(notesInWindow(100, 3700.5)).toEqual([]);
  });

  it("時刻の上限は 1e7 秒ちょうどまで通常、超えると空", () => {
    expect(notesInWindow(1e7 - 10, 1e7).length).toBeGreaterThan(0);
    expect(notesInWindow(1e7 - 10, 1e7 + 1)).toEqual([]);
    expect(notesInWindow(1e7 + 1, 1e7 + 2)).toEqual([]);
  });

  it("周波数は MIDI 番号から決まり、旋律の最初の音は 64 番(約 329.63Hz)", () => {
    const first = notesInWindow(0, 1e-6).find((n) => n.wave === "triangle")!;
    expect(first.hz).toBeCloseTo(329.6276, 3);
    expect(first.durSec).toBeCloseTo(1.5 * (60 / 76), 9);
    const bass = notesInWindow(0, 1e-6).find((n) => n.wave === "sine")!;
    expect(bass.hz).toBeCloseTo(130.8128, 3);
  });

  it("ループ境界をまたぐ窓、大きい時刻でも、ループ 1 回分と同じ数が返る", () => {
    const per = MELODY.length + BASS.length;
    expect(notesInWindow(LOOP_SEC - 0.01, LOOP_SEC + 0.01).length).toBe(
      notesInWindow(LOOP_SEC - 0.01, LOOP_SEC).length +
        notesInWindow(LOOP_SEC, LOOP_SEC + 0.01).length,
    );
    expect(notesInWindow(1000 * LOOP_SEC, 1001 * LOOP_SEC).length).toBe(per);
    expect(notesInWindow(1e6, 1e6 + LOOP_SEC).length).toBe(per);
  });

  it("範囲外・非有限・逆転した窓は空で、例外を出さない", () => {
    const bad: [number, number][] = [
      [-1, 1],
      [-Infinity, 1],
      [0, Infinity],
      [NaN, 1],
      [0, NaN],
      [2, 1],
      [1, 1],
      [0, 1e9],
      [1e300, 1e300 + 1],
    ];
    for (const [a, b] of bad) expect(notesInWindow(a, b), `${a},${b}`).toEqual([]);
    for (const a of ["1", null, undefined, {}] as unknown[])
      expect(notesInWindow(a as number, 5)).toEqual([]);
  });

  it("連続した 2 つの窓の連結は、全体の窓と一致する(重複も取りこぼしも無い)", () => {
    const t = fc.double({ min: 0, max: 200, noNaN: true });
    fc.assert(
      fc.property(fc.tuple(t, t, t), ([x, y, z]) => {
        const [a, b, c] = [x, y, z].sort((p, q) => p - q) as [number, number, number];
        expect([...notesInWindow(a, b), ...notesInWindow(b, c)]).toEqual(notesInWindow(a, c));
      }),
      { numRuns: 100 },
    );
  }, 5000);
});

describe("midiToHz", () => {
  it("69 番は 440Hz、60 番は約 261.63Hz", () => {
    expect(midiToHz(69)).toBe(440);
    expect(midiToHz(60)).toBeCloseTo(261.6256, 3);
    expect(midiToHz(81)).toBeCloseTo(880, 9);
  });
});

describe("音量", () => {
  it("親ゲインの既定は 0.12、上限は 0.2", () => {
    expect(MASTER_GAIN_DEFAULT).toBe(0.12);
    expect(MASTER_GAIN_MAX).toBe(0.2);
    expect(MASTER_GAIN_DEFAULT).toBeLessThanOrEqual(MASTER_GAIN_MAX);
  });
});

describe("bgmPlan", () => {
  const stages = ["title", "playing", "ended"] as const;
  const reasons = [null, "turned", "timeout", "exhausted"] as const;

  it("全組み合わせ: 鳴らすのは playing で、ミュートでも裏でもないときだけ", () => {
    let count = 0;
    for (const stage of stages)
      for (const muted of [false, true])
        for (const hidden of [false, true])
          for (const reason of reasons) {
            const input = { stage, muted, hidden, reason };
            const before = JSON.stringify(input);
            const plan = bgmPlan(input);
            expect(JSON.stringify(input)).toBe(before);
            expect(plan.play, before).toBe(stage === "playing" && !muted && !hidden);
            count++;
          }
    expect(count).toBe(48);
  });

  it("消え方の秒数: 振り向きは 0.15、時間切れと苦情は 0.6", () => {
    const base = { stage: "ended", muted: false, hidden: false } as const;
    expect(bgmPlan({ ...base, reason: "turned" }).fadeSec).toBe(0.15);
    expect(bgmPlan({ ...base, reason: "timeout" }).fadeSec).toBe(0.6);
    expect(bgmPlan({ ...base, reason: "exhausted" }).fadeSec).toBe(0.6);
    expect(bgmPlan({ ...base, reason: null }).fadeSec).toBe(0.6);
  });

  it("ミュートや裏でも、終わりの秒数は同じ(どの終わりかは音の有無に出ない)", () => {
    expect(bgmPlan({ stage: "ended", muted: true, hidden: true, reason: "turned" }).fadeSec).toBe(
      0.15,
    );
  });
});
