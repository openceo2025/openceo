/**
 * An employee whose agency's money ran out (ADR 0178).
 *
 * A plan's limit comes back by itself (ADR 0076, ADR 0110); a balance does
 * not. Seen 2026-12-16/17: DeepSeek's `402 Insufficient Balance` was taken
 * for an ordinary failure, so the secretary was woken for every sorting,
 * notice and schedule, failed at once each time, and every failure waited
 * for the owner as one more unread answer.
 *
 * Pure: the words of a failure in, whether money stopped it out; a turn and
 * who the employee is now in, whether they are still out of credit.
 */

import type { TurnView } from "./types.ts";

/**
 * What an endpoint says when the money behind the employee ran out:
 * DeepSeek's `API Error: 402 Insufficient Balance` (seen 2026-12-16),
 * Anthropic's "Your credit balance is too low", OpenAI's
 * `insufficient_quota`. Not a limit: waiting does not bring it back.
 */
export const NO_CREDIT =
  /API Error: 402\b|insufficient[ _]balance|credit balance is too low|insufficient[ _]quota|残高不足/iu;

/** How the reason of such a failure begins, so the record says which it was. */
export const CREDIT_OUT_MARK = "派遣元の残高が切れています";

/** Whether a failure's own words say the money ran out. */
export function noCredit(error: string): boolean {
  return NO_CREDIT.test(error);
}

/**
 * Why the turn failed, in the owner's words. It names the agency and the
 * model the employee had, so a change of either is what wakes them again.
 */
export function creditOutReason(agencyLabel: string, model: string): string {
  return `${CREDIT_OUT_MARK}（${agencyLabel}・${model || "既定のモデル"}）。入金するか、社員管理の「モデル」で別のモデルに変えてください。それまで、知らせ・定期予定・同僚の相談では起こさず、預かっておきます。入金したら、話しかけると戻ります。`;
}

/** Whether a turn failed because the money ran out (ADR 0178). */
export function failedForCredit(turn: TurnView | null | undefined): boolean {
  return (
    turn !== null &&
    turn !== undefined &&
    turn.status === "failed" &&
    turn.stopped !== true &&
    turn.error.startsWith(CREDIT_OUT_MARK)
  );
}

/**
 * Whether the employee is still out of credit: their newest turn failed for
 * it, with the agency and model they have now. A turn since, or another
 * agency or model, ends it.
 */
export function outOfCredit(
  latest: TurnView | null | undefined,
  agencyLabel: string,
  model: string,
): boolean {
  return (
    failedForCredit(latest) &&
    latest?.error === creditOutReason(agencyLabel, model)
  );
}
