/** Display metadata only. Team membership still comes from teams.json (ADR 0115). */
export interface TeamColour {
  readonly colour: string;
  /** A permanent number, also usable when colours are hard to distinguish. */
  readonly mark: string;
}

export type TeamColourSlots = Readonly<Record<string, number>>;

const PALETTE = [
  "#69b9ed", // blue
  "#edac62", // orange
  "#74cc9b", // green
  "#c49aeb", // violet
  "#ed829d", // rose
  "#d5d16d", // yellow
  "#70d2d0", // turquoise
  "#a4adee", // periwinkle
  "#d8aa91", // clay
  "#bad58a", // lime
  "#dd9ed1", // mauve
  "#9dc8d7", // slate
] as const;

/** Never reuse a retired team's slot: a rename, reorder or addition keeps its colour. */
export function allocateTeamColours(
  kept: TeamColourSlots,
  ids: readonly string[],
): TeamColourSlots {
  const slots = { ...kept };
  let next = Math.max(-1, ...Object.values(slots)) + 1;
  for (const id of [...new Set(ids)].sort()) {
    if (!Object.hasOwn(slots, id)) {
      Object.defineProperty(slots, id, {
        value: next++,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return slots;
}

/** Validate the small local record before using it for CSS or allocation. */
export function readTeamColourSlots(value: unknown): TeamColourSlots {
  if (value === null) return {};
  if (
    typeof value !== "object" ||
    !("version" in value) ||
    value.version !== 1 ||
    !("slots" in value) ||
    !value.slots ||
    typeof value.slots !== "object" ||
    Array.isArray(value.slots)
  )
    throw new Error("机のチーム色の記録を読めません。");
  const slots: Record<string, number> = {};
  const used = new Set<number>();
  for (const [id, slot] of Object.entries(value.slots)) {
    if (
      !/^[A-Za-z0-9_-]{1,64}$/u.test(id) ||
      typeof slot !== "number" ||
      !Number.isSafeInteger(slot) ||
      slot < 0 ||
      slot > 1_000_000 ||
      used.has(slot)
    )
      throw new Error("机のチーム色の記録を読めません。");
    Object.defineProperty(slots, id, { value: slot, enumerable: true });
    used.add(slot);
  }
  return slots;
}

export function teamColour(slot: number): TeamColour {
  return {
    colour:
      PALETTE[slot] ??
      `hsl(${((slot * 137.508) % 360).toFixed(3)} 58% ${slot % 2 === 0 ? 65 : 76}%)`,
    mark: String(slot + 1),
  };
}
