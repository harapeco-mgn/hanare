import { SLOT_COUNT } from "./types";

/**
 * 区画 slot から distance だけ離れた区画の番号(左から順)。
 * 温室は区画の並びに含めない。温室を渡すと空になる。
 */
export function neighborsOf(slot: number, distance: number): number[] {
  if (!Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT) return [];
  if (!Number.isInteger(distance) || distance < 1) return [];
  return [slot - distance, slot + distance].filter((n) => n >= 0 && n < SLOT_COUNT);
}
