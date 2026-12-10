import { BgmPlayer, type CtxLike } from "../bgmPlayer";

type CtxConstructor = new () => unknown;

/** ブラウザの AudioContext を作る。無い環境・作れない環境は null。 */
function createContext(): CtxLike | null {
  const scope = window as unknown as {
    AudioContext?: CtxConstructor;
    webkitAudioContext?: CtxConstructor;
  };
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  return Ctor === undefined ? null : (new Ctor() as CtxLike);
}

/** 実ブラウザとの接続だけ。判断は BgmPlayer と bgm.ts にある。 */
export function createBgm(muted: boolean): BgmPlayer {
  return new BgmPlayer(
    createContext,
    {
      set: (fn, ms) => setInterval(fn, ms),
      clear: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    },
    muted,
  );
}
