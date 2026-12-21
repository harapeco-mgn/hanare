import {
  PLACE_COUNT,
  VISITOR_CHANCE,
  VISITOR_TURNS,
  upcoming,
  type EndReason,
  type VisitorKind,
} from "@hanare/rules";
import type { Pose } from "./effects";
import { headingOf } from "./result";
import type { Session } from "./session";
import { texts } from "./texts";

/** 受付・次の3人を出さない、人のいない花畑(タイトルの背景)。 */
export function emptySlots(placeCount: number = PLACE_COUNT): readonly SlotView[] {
  return Array.from({ length: placeCount }, (_, slot) => ({
    slot,
    kind: null,
    turned: false,
    badge: null,
    pressable: false,
  }));
}

/** 頭上の2段表示。上段は残りターンか確率、下段は経過ターン。 */
export interface Badge {
  readonly upper: string;
  readonly lower: string | null;
}

export interface SlotView {
  readonly slot: number;
  readonly kind: VisitorKind | null;
  /** 振り向いて正面を向いている(隣り合いで終わったときの、turnedSlot の人だけ。振り向く時刻まで偽)。 */
  readonly turned: boolean;
  readonly badge: Badge | null;
  /** 押せる(空きかつ終了前。隣り合いは見ない)。 */
  readonly pressable: boolean;
}

export interface PersonView {
  readonly kind: VisitorKind;
  readonly label: string;
}

export interface EndView {
  readonly reason: EndReason;
  readonly heading: string;
  readonly served: string;
}

/** 画面が描くのに必要なものだけを集めた、表示用のデータ。 */
export interface View {
  readonly slots: readonly SlotView[];
  readonly reception: PersonView;
  readonly upcoming: readonly PersonView[];
  /** 制限時間の残りの割合(0〜1)。 */
  readonly timeFraction: number;
  readonly ended: EndView | null;
  readonly waitPressable: boolean;
  readonly waitLabel: string;
}

/** 頭上の上段。残りターン型は「あとN」、確率型は「N%」。 */
export function upperLabel(kind: VisitorKind, turnsLeft: number | null): string {
  if (turnsLeft !== null) return texts.turnsLeft(turnsLeft);
  return texts.chance(Math.round((VISITOR_CHANCE[kind] ?? 0) * 100));
}

/** pose は先にいた人の姿勢(既定は振り向いたあと)。正面になるまで turned は偽で、吹き出しも出ない。 */
export function buildView(session: Session, timeFraction: number, pose: Pose = "front"): View {
  const state = session.state;
  const ended = state.ended;
  const over = ended !== null;
  const slots: SlotView[] = [];
  for (let slot = 0; slot < state.occupancy.length; slot++) {
    const o = state.occupancy[slot] ?? null;
    const elapsed = session.elapsedAt(slot);
    slots.push({
      slot,
      kind: o === null ? null : o.kind,
      turned:
        ended?.reason === "turned" && ended.turnedSlot === slot && o !== null && pose === "front",
      badge:
        o === null || elapsed === null
          ? null
          : { upper: upperLabel(o.kind, o.turnsLeft), lower: texts.elapsed(elapsed) },
      pressable: !over && o === null,
    });
  }
  const person = (kind: VisitorKind): PersonView => ({
    kind,
    label: upperLabel(kind, VISITOR_TURNS[kind]),
  });
  return {
    slots,
    reception: person(state.reception.kind),
    upcoming: upcoming(state).map((v) => person(v.kind)),
    timeFraction,
    ended:
      ended === null
        ? null
        : {
            reason: ended.reason,
            heading: headingOf(ended.reason),
            served: texts.served(state.served),
          },
    waitPressable: !over,
    waitLabel: texts.waitButton(state.waitsLeft),
  };
}
