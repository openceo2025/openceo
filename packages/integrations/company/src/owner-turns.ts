import { grantOf } from "./records.ts";
import type { TurnView } from "./types.ts";

/**
 * The owner's own words behind a turn (ADR 0100).
 *
 * These two answers are what the rest of the company asks about a turn: was
 * it the owner who asked for this, and which of their words allowed it. They
 * are kept in a file of their own so the request list (CO-093, ADR 0116) can
 * read them without loading the whole service.
 */

/**
 * OpenCEO started this turn for the owner's own words (ADR 0100): not a
 * colleague, OpenCEO, a schedule, a retrospective, or an employee's request.
 * Work carries the owner's words only when the owner started it themselves.
 */
export function ownersOwnTurn(turn: TurnView): boolean {
  return (
    !turn.from &&
    !turn.system &&
    !turn.retrospective &&
    !turn.noticeId &&
    !turn.said.startsWith("（予約していたこと）") &&
    // What the retired review card said for the owner (CO-063).
    !turn.said.startsWith("社長が会話の確認欄で") &&
    (!turn.projectId ||
      (turn.granted !== undefined &&
        turn.granted.turnId === undefined &&
        turn.granted.said === turn.said))
  );
}

/**
 * The owner's words a turn carries, for a schedule set in it (ADR 0109):
 * the words its work was granted on, or the owner's own words when the
 * owner started it. Never a colleague's, a schedule's or OpenCEO's.
 */
export function grantOfTurn(
  turn: TurnView,
): { said: string; at: string; turnId?: string } | undefined {
  if (turn.granted) return grantOf(turn.granted);
  return ownersOwnTurn(turn)
    ? { said: turn.said, at: turn.startedAt, turnId: turn.id }
    : undefined;
}
