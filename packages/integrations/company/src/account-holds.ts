/**
 * Accounts that wait for a person (ADR 0154).
 *
 * On 2026-12-07 X sent the company's X account to its human check
 * (x.com/account/access): a QR code only the owner can answer on a phone.
 * One employee saw it and said so. Three minutes later another asked a
 * colleague to measure that account, with "stop if the check appears" in
 * the words. The colleague ran one command that opened sixteen pages one
 * after another, each landing on the check, until the owner killed the
 * company. Words could not stop a command already running, and nothing the
 * company kept said the account was waiting for a person.
 *
 * A hold is that record: this account waits for the owner, and nobody
 * touches it until the owner says it is done. It is set by what saw the
 * check: a tool's own line in what a command printed, or an employee's
 * `hold_account`. Only the owner lifts it. While it stands, OpenCEO does not
 * publish to it, does not start a posting run for it, and tells everybody
 * at the start of every run.
 *
 * Pure: records in, records and words out.
 */

export interface AccountHold {
  /** `platform/name`, as Publisher's routes name an account: `x/example`. */
  readonly account: string;
  /** What was seen, in a line. */
  readonly reason: string;
  /** UTC ISO. */
  readonly since: string;
  /** The employee whose run saw it, or `openceo`. */
  readonly by: string;
  /** Where it was seen: a tool and what it was doing. */
  readonly evidence?: string;
  /** The turn that saw it. */
  readonly turnId?: string;
}

/**
 * The line a tool prints when it meets a check a person must answer:
 * `OPENCEO_ACCOUNT_HOLD {"account":"x/example","reason":"..."}`, alone on
 * its line. OpenCEO reads it from what a run's command printed.
 */
export const HOLD_MARK = "OPENCEO_ACCOUNT_HOLD";

export const REASON_LIMIT = 200;
export const EVIDENCE_LIMIT = 200;
const ACCOUNT_LIMIT = 60;
/** More than this many at once is not a hold, it is a mistake. */
export const HOLD_LIMIT = 20;

const NAME = /^[a-z0-9]+\/[a-z0-9][a-z0-9._-]*$/u;
const R10_NAME = /^([a-z0-9]+)-([a-z0-9][a-z0-9._-]*)$/u;

/**
 * An account's one name: `x/example`. R10 names the same account
 * `x-example`, and that is taken too. Anything else is no account.
 */
export function accountName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase();
  if (!name || name.length > ACCOUNT_LIMIT) return null;
  if (NAME.test(name)) return name;
  const r10 = R10_NAME.exec(name);
  return r10 ? `${r10[1]}/${r10[2]}` : null;
}

function oneLine(value: unknown, limit: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/gu, " ").trim().slice(0, limit)
    : "";
}

export function isAccountHold(value: unknown): value is AccountHold {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    accountName(one["account"]) === one["account"] &&
    typeof one["reason"] === "string" &&
    typeof one["since"] === "string" &&
    !Number.isNaN(Date.parse(one["since"])) &&
    typeof one["by"] === "string" &&
    (one["evidence"] === undefined || typeof one["evidence"] === "string") &&
    (one["turnId"] === undefined || typeof one["turnId"] === "string")
  );
}

/** The holds a kept record holds; anything unreadable is left out. */
export function holdsFrom(record: unknown): AccountHold[] {
  const holds = (record as { holds?: unknown } | null)?.holds;
  return Array.isArray(holds) ? holds.filter(isAccountHold) : [];
}

export interface HoldMark {
  readonly account: string;
  readonly reason: string;
  readonly evidence?: string;
}

/**
 * The hold lines in what a command printed. A line must be the mark, one
 * space and a JSON object naming an account, alone on its line: the source
 * of a tool, or a page that quotes the mark, does not make one.
 */
export function holdMarks(output: string): HoldMark[] {
  const found = new Map<string, HoldMark>();
  for (const raw of output.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line.startsWith(`${HOLD_MARK} {`)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line.slice(HOLD_MARK.length + 1));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      continue;
    const fields = parsed as Record<string, unknown>;
    const account = accountName(fields["account"]);
    if (!account || found.has(account)) continue;
    const reason =
      oneLine(fields["reason"], REASON_LIMIT) || "人の確認が要る画面が出ました";
    const evidence = oneLine(fields["evidence"], EVIDENCE_LIMIT);
    found.set(account, { account, reason, ...(evidence ? { evidence } : {}) });
  }
  return [...found.values()];
}

/**
 * The list with one more hold, or the same list when the account is already
 * held: the first time it was seen stays, so the owner sees since when.
 */
export function withHold(
  holds: readonly AccountHold[],
  hold: AccountHold,
): { readonly holds: readonly AccountHold[]; readonly added: boolean } {
  if (holds.some((one) => one.account === hold.account))
    return { holds, added: false };
  if (holds.length >= HOLD_LIMIT) return { holds, added: false };
  return { holds: [...holds, hold], added: true };
}

/** The list without the account's hold, and the hold taken off. */
export function withoutHold(
  holds: readonly AccountHold[],
  account: string,
): {
  readonly holds: readonly AccountHold[];
  readonly lifted: AccountHold | null;
} {
  const lifted = holds.find((one) => one.account === account) ?? null;
  return {
    holds: lifted ? holds.filter((one) => one !== lifted) : holds,
    lifted,
  };
}

/** The hold that stands on a Publisher destination (`x/example`), if any. */
export function holdOn(
  holds: readonly AccountHold[],
  destination: unknown,
): AccountHold | null {
  const account = accountName(destination);
  return account
    ? (holds.find((one) => one.account === account) ?? null)
    : null;
}

/**
 * The hold on where a Publisher request goes (`x` or `note`), read from the
 * request's review: each target names its platform and its account as R10
 * does (`route.account_ref: "x-example"`). Null when nothing there is held.
 */
export function holdOnTargets(
  holds: readonly AccountHold[],
  review: unknown,
  destination: unknown,
): AccountHold | null {
  if (holds.length === 0 || typeof destination !== "string") return null;
  const direct = holdOn(holds, destination);
  if (direct) return direct;
  const targets = (review as { targets?: unknown } | null)?.targets;
  if (!Array.isArray(targets)) return null;
  const platform = destination.trim().toLowerCase();
  for (const target of targets) {
    const route = (target as { route?: unknown } | null)?.route as
      Record<string, unknown> | undefined;
    if (!route || String(route["platform"] ?? "").toLowerCase() !== platform)
      continue;
    const held = holdOn(holds, route["account_ref"]);
    if (held) return held;
  }
  return null;
}

/**
 * What every run is told first while a hold stands, so nobody asks for,
 * or starts, what touches the account.
 */
export function holdLead(holds: readonly AccountHold[]): string {
  if (holds.length === 0) return "";
  const names = holds
    .map((one) => `${one.account}（${one.reason}）`)
    .join("、");
  return `【止めてあるアカウント】${names}。人の確認（Xの人間確認やログインなど）が出たので、オーナーが確認を通して止めを外すまで、このアカウントを開く・測る・投稿する仕事はしません。頼むことも、引き受けることもしないでください。頼まれたら、止めてあることだけを伝えて終えてください。確認画面は押さず、回避もしません。オーナーには OpenCEO が1回伝えてあり、オフィスの「止めてあるアカウント」に出ています。報告のたびに確認を頼み直したり、ask_owner で聞き直したり、社長を呼ぶ待ちメモにしたりしないでください。止めが外れたら OpenCEO が知らせます。\n\n`;
}

/**
 * Said to an employee who asks for a hold (`hold_account`), or why it is
 * not one.
 */
export function holdFromTool(args: Readonly<Record<string, unknown>>):
  | {
      readonly account: string;
      readonly reason: string;
      readonly evidence?: string;
    }
  | string {
  const account = accountName(args["account"]);
  if (!account)
    return "account に、止めるアカウントを `x/アカウント名` の形（Publisher の経路の名前と同じ。例: x/example）で書いてください。";
  const reason = oneLine(args["reason"], REASON_LIMIT);
  if (!reason)
    return "reason に、何が出たかを1行で書いてください（例: Xの人間確認の画面 x.com/account/access が出た）。";
  const evidence = oneLine(args["evidence"], EVIDENCE_LIMIT);
  return { account, reason, ...(evidence ? { evidence } : {}) };
}

/**
 * Whether words name an account (ADR 0166): `x/name`, `@name`, the R10
 * name `x-name`, or the name alone as a word. A name shorter than four
 * letters is only taken with its platform or `@`, so a short word in
 * passing is not taken for it.
 */
export function mentionsAccount(text: string, account: string): boolean {
  const [platform, name] = account.split("/");
  if (!platform || !name) return false;
  const words = text.toLowerCase();
  const edge = "[^a-z0-9_.-]";
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const forms = [
    `${platform}/${quoted}`,
    `${platform}-${quoted}`,
    `@${quoted}`,
    ...(name.length >= 4 ? [quoted] : []),
  ];
  return forms.some((form) =>
    new RegExp(`(^|${edge})${form}($|${edge})`, "u").test(words),
  );
}

/** The held account words name, if any (ADR 0166). */
export function heldIn(
  text: string,
  holds: readonly AccountHold[],
): AccountHold | null {
  return holds.find((one) => mentionsAccount(text, one.account)) ?? null;
}
