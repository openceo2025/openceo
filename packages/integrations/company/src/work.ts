/**
 * Real work: projects, and the approvals that bind every change to the owner
 * (CO-019, ADR 0064).
 *
 * A project is a folder on this PC and the Mind Atlas card it is tracked
 * under. An employee asked to work on one runs in its folder, where Codex may
 * write inside the folder and Claude may edit and run commands, but every
 * write and every command not known to be read-only waits for the owner. What
 * the owner sees is exactly what the agent asked to do, and a decision is
 * accepted only for that request, with its fingerprint, before it expires
 * (INV-007). Pure.
 */

export interface Project {
  readonly id: string;
  readonly name: string;
  /** An absolute folder on this PC. */
  readonly folder: string;
  /** The Mind Atlas card the project is tracked under, by its title. */
  readonly atlasCard: string;
  readonly createdAt: string;
  /**
   * A shared foundation everybody uses, like R10 (ADR 0095): nobody is in
   * charge of it and any employee may work in it without being put on it.
   * Approvals for changes and anything external are unchanged.
   */
  readonly shared?: boolean;
  /**
   * Only one may use it at a time (ADR 0096), like R10, which moves this
   * PC's mouse and browser: employees take turns on it.
   */
  readonly oneAtATime?: boolean;
  /**
   * MCP servers on this PC that work in this project does not get, by
   * server name (ADR 0168). None by default: every server, as before. Only
   * Claude Code honours it so far.
   */
  readonly withheldMcp?: readonly string[];
}

/** OpenCEO's own servers: the company's work needs them (ADR 0168). */
export const COMPANY_MCP_SERVERS: readonly string[] = ["openceo", "mind_atlas"];

/** How many servers one project may withhold. */
export const WITHHELD_MCP_MAX = 30;

/**
 * Reads the servers a project withholds, from a list or from words like
 * "Roblox_Studio, github" (ADR 0168). Empty is none withheld. Returns the
 * refusal in words when a name cannot be a server's, or is OpenCEO's own.
 */
export function readWithheldMcp(
  value: unknown,
): { readonly names: string[] } | { readonly refusal: string } {
  const raw = Array.isArray(value)
    ? value.map((one) => String(one))
    : typeof value === "string"
      ? value.split(/[,、\s]+/u)
      : null;
  if (!raw) return { refusal: "渡さない MCP は、名前の並びで書いてください。" };
  const names = [
    ...new Set(
      raw.map((one) => one.trim().replace(/^mcp__/u, "")).filter(Boolean),
    ),
  ];
  const bad = names.find((one) => !/^[A-Za-z0-9_-]{1,64}$/u.test(one));
  if (bad !== undefined) {
    return {
      refusal: `「${bad}」は MCP の名前として読めません（英数字と _ - だけです）。`,
    };
  }
  const own = names.find((one) => COMPANY_MCP_SERVERS.includes(one));
  if (own !== undefined) {
    return { refusal: `「${own}」は OpenCEO の仕事に要るので、外せません。` };
  }
  if (names.length > WITHHELD_MCP_MAX) {
    return { refusal: `渡さない MCP は${WITHHELD_MCP_MAX}個までです。` };
  }
  return { names };
}

/**
 * How long a request for approval waits for the owner before it is refused.
 * A day (ADR 0142): the owner answers in OpenCEO when they next look, and a
 * request is not refused because nobody happened to be at the screen.
 */
export const APPROVAL_MINUTES = 24 * 60;

/** One change an approval would let through: a file and what lands in it. */
export interface ApprovalChange {
  readonly path: string;
  readonly kind: string;
  readonly diff: string;
}

/** A request for the owner's approval, as the office shows it. */
export interface ApprovalView {
  readonly requestId: string;
  readonly employeeId: string;
  readonly turnId: string;
  /** `command`, `file`, or another tool. */
  readonly category: string;
  readonly toolName: string;
  /** The command line, for a command. */
  readonly command: string;
  readonly cwd: string;
  readonly changes: readonly ApprovalChange[];
  /** Why the agent says it needs this, in its words. */
  readonly reason: string;
  readonly requestedAt: string;
  readonly expiresAt: string;
  /** sha256 of what is shown; a decision must carry it. */
  readonly fingerprint: string;
}

/** The decisions an owner can make, as the provider spells them. */
export function decisionFor(
  provider: "claude" | "codex",
  allow: boolean,
): string {
  if (provider === "codex") return allow ? "accept" : "decline";
  return allow ? "allow" : "deny";
}

/**
 * A project from what the owner wrote: the name on the first line, the folder
 * on the second, and optionally the Mind Atlas card's title on the third
 * (the name when left out). Null with a reason when it is not one.
 */
export function projectFromText(
  text: unknown,
): { name: string; folder: string; atlasCard: string } | { problem: string } {
  if (typeof text !== "string")
    return { problem: "プロジェクトの名前とフォルダを書いてください。" };
  const [name = "", folder = "", card = ""] = text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((one) => one.trim());
  if (!name) return { problem: "1行目にプロジェクトの名前を書いてください。" };
  if (!folder)
    return {
      problem:
        "2行目に、この PC のフォルダの場所を書いてください（例: C:\\Users\\you\\project）。",
    };
  if (!/^(?:[A-Za-z]:[\\/]|\/|\\\\)/u.test(folder)) {
    return {
      problem:
        "フォルダは、C:\\ から始まる場所のように、最初から書いてください。",
    };
  }
  return {
    name: name.slice(0, 80),
    folder: folder.replace(/[\\/]+$/u, ""),
    atlasCard: (card || name).slice(0, 120),
  };
}

/** What an approval shows, bounded, from a bridge `approval_requested`. */
export function approvalContent(event: Record<string, unknown>): {
  category: string;
  toolName: string;
  command: string;
  cwd: string;
  changes: ApprovalChange[];
  reason: string;
} {
  const text = (value: unknown, limit: number) =>
    typeof value === "string" ? value.slice(0, limit) : "";
  const changes = (Array.isArray(event["changes"]) ? event["changes"] : [])
    .slice(0, 20)
    .map((raw) => {
      const one = (raw ?? {}) as Record<string, unknown>;
      return {
        path: text(one["path"], 1000),
        kind: text(one["kind"], 40),
        diff: text(one["diff"], 13_000),
      };
    });
  return {
    category: text(event["category"], 40) || "tool",
    toolName: text(event["toolName"], 80),
    command: text(event["command"], 4000),
    cwd: text(event["cwd"], 1000),
    changes,
    // Auto mode's safety check did not run for it (ADR 0159): the owner is
    // the only check, and 許可する covers this one call.
    reason:
      event["autoModeUnchecked"] === true
        ? `${AUTO_MODE_UNCHECKED_NOTE}${text(event["reason"], 1900)}`
        : text(event["reason"], 2000),
  };
}

/** What an approval says first when auto mode could not check it. */
export const AUTO_MODE_UNCHECKED_NOTE =
  "自動の安全チェックが動かなかった操作です（許可はこの1回だけ）。";

/** sha256 of what an approval shows, so a decision is about exactly that. */
export async function fingerprintOf(content: {
  readonly toolName: string;
  readonly command: string;
  readonly cwd: string;
  readonly changes: readonly ApprovalChange[];
}): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      content.toolName,
      content.command,
      content.cwd,
      content.changes,
    ]),
  );
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function isProject(value: unknown): value is Project {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["name"] === "string" &&
    typeof one["folder"] === "string" &&
    typeof one["atlasCard"] === "string" &&
    typeof one["createdAt"] === "string" &&
    (one["withheldMcp"] === undefined ||
      (Array.isArray(one["withheldMcp"]) &&
        one["withheldMcp"].every((name) => typeof name === "string")))
  );
}

/** The project with these MCP servers withheld; none drops the field (ADR 0168). */
export function withWithheldMcp(
  project: Project,
  names: readonly string[],
): Project {
  if (names.length > 0) return { ...project, withheldMcp: [...names] };
  const kept: Record<string, unknown> = { ...project };
  delete kept["withheldMcp"];
  return isProject(kept) ? kept : project;
}

/** The part of an employee's instructions that says what this work is. */
export function workBrief(
  project: Project,
  room: string,
  space?: string,
  child = false,
  granted?: { readonly said: string },
): string[] {
  if (child) return childWorkBrief(project, room);
  return [
    `# この仕事`,
    ``,
    `- これは社長から頼まれた仕事です。プロジェクト「${project.name}」のフォルダ（${project.folder}）で作業します。`,
    // The owner's words are this work's approval (ADR 0098).
    ...(granted
      ? [
          `- 社長が会話ではっきり頼んだ仕事です。社長の言葉:「${granted.said}」`,
          `- この言葉が、この仕事の承認です。言葉の範囲の書き換え・コマンド・公開は、社長の承認済みとして進めてください。このプロジェクトのフォルダと、会社の控え室（あなたや同僚の控え室にある引き継ぎや進捗のファイル）の中の書き換えとコマンドは、OpenCEO がそのまま通します。確かめるために止まったり、社長に聞き返したりしないでください。`,
          `- 社長の言葉にない公開・送信・支払い・取り消せない操作や、頼まれたより広いことはしません。要りそうなら、終わりに提案として書いてください。`,
        ]
      : []),
    `- ファイルを書き換えたり、コマンドを実行したりできます。${granted ? "このフォルダと控え室の外の書き換えと、読むだけでないコマンド" : "書き換えと、読むだけでないコマンド"}は、実行しようとすると道具が自動で社長に承認を求め、答えが出るまで待ちます。読むだけのコマンドと、このフォルダの中でテストを走らせること（npm test、node --test）や、このプロジェクトのスクリプトを node で動かして確かめること（node cli.js など）も、そのまま通ります。`,
    `- 読むときは、Get-Content、rg、Get-ChildItem、Select-String、git status／diff／log のような、読むだけと分かる単純なコマンドを使ってください。{ } のスクリプトや、プログラムを動かすものを混ぜると、読むだけでも社長の承認が要ります。`,
    `- ですから「〜してよいですか」と文章で聞いて止まらないでください。必要なことは、そのまま実行してください。それが社長への承認の求めになります。断られたら、別のやり方を考えるか、できない理由を書いて終えてください。`,
    `- 仕事は、頼まれたことが終わるまで続けてください。終えるときは、何を変え、何で確かめたか、残ったことを短く書いてください。`,
    `- 変える前に、何をなぜ変えるかを考え、必要な分だけ変えてください。git の push、公開、送信、支払い、消すことは、社長がはっきり頼んだときだけです。`,
    space
      ? `- このプロジェクトのスペースは Mind Atlas の「${space}」です（道具に space: "${space}" を渡します）。始める前に、その木を読んでください。社長のスペースの「${project.atlasCard}」の枝に前からの文脈があれば、それも読んでかまいません。この仕事の枝をプロジェクトのスペースに作り、調べたこと・決めたこと・やったことを、意味の合う枝にノードとして置きながら進め、終わったら状態を needs_review にしてください。`
      : `- このプロジェクトの文脈は、Mind Atlas のスペースの「${project.atlasCard}」の枝にあります。始める前に、その枝を探して（なければ根の下に作り）、根からの流れと下の枝を読んでください。この仕事の枝をその下に作り、調べたこと・決めたこと・やったことを、意味の合う枝にノードとして置きながら進め、終わったら状態を needs_review にしてください。`,
    `- あなたの控え室は ${room} です。会社の会話は ${room} の COMPANY_LOG.md にあります。`,
    // The plan's limit stops a run before its last words (ADR 0129).
    `- 長い仕事は、コミットするたびに write_work_state で状態を書いてください（読んだ version を based_on に。新しければ based_on 0 で、頼まれたことをそのまま goal に）。利用枠で止まると、返事の最後の state の枠まで届かないからです。`,
    ``,
  ];
}

/**
 * The same, for the child's room: one Roblox folder, no company, no Mind
 * Atlas, no publishing (ADR 0091).
 */
function childWorkBrief(project: Project, room: string): string[] {
  return [
    `# この仕事`,
    ``,
    `- これは、この部屋の持ち主から頼まれたゲーム作りの仕事です。プロジェクト「${project.name}」のフォルダ（${project.folder}）で作業します。`,
    `- ファイルを書き換えたり、コマンドを実行したりできます。この部屋では、書き換えもコマンドも、そのまま実行されます。`,
    `- 書き込みは、このフォルダの中だけにしてください。ほかのフォルダは読みません。`,
    `- 読むときは、Get-Content、rg、Get-ChildItem、Select-String のような、読むだけと分かる単純なコマンドを使ってください。`,
    `- 仕事は、頼まれたことが終わるまで続けてください。終えるときは、何を作り、どうやって動かすかを、やさしい日本語で短く書いてください。`,
    `- 外部への公開・送信・購入・課金はしません。Roblox への公開もしません。`,
    `- 相手は子どもです。むずかしい言葉を使わず、次に何をするかを1つずつ伝えてください。`,
    `- あなたの控え室は ${room} です。`,
    ``,
  ];
}
