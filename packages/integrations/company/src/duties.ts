/**
 * What each employee does again and again, and where it is done (ADR 0098).
 *
 * The owner asks "にっちの投稿して" and expects it done. The employee must
 * know, every time, which project the work goes to and where its handover
 * and progress files are, without the owner naming a folder. The employee
 * keeps these notes themselves; they are shown in their brief.
 */

export interface Duty {
  /** What the duty is, e.g. にっちの note 公開（毎日20本まで）. */
  readonly duty: string;
  /** The project the work is sent to, as list_projects names it. */
  readonly project: string;
  /** Where its handover, progress and steps are: files, Mind Atlas branches. */
  readonly where: string;
  readonly updatedAt: string;
}

/** The most an employee keeps; the newest stay. */
export const DUTIES_KEPT = 20;

export function isDuty(value: unknown): value is Duty {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["duty"] === "string" &&
    typeof one["project"] === "string" &&
    typeof one["where"] === "string" &&
    typeof one["updatedAt"] === "string"
  );
}

/** A field as kept: one line for the name and project, a few for where. */
export function dutyText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The duties as the brief shows them. */
export function dutiesBrief(duties: readonly Duty[]): string[] {
  return [
    `# あなたの担当の仕事`,
    ``,
    ...(duties.length === 0
      ? [
          `- まだ控えていません。くり返す仕事を任されたり引き継いだりしたら、openceo の note_my_duty で、何を・どのプロジェクトで・どこを見て進めるかを控えてください。`,
        ]
      : [
          `- 社長に頼まれたら、ここのプロジェクトに assign_work で回し、ここの場所を見て進めてください。変わったら note_my_duty で直してください。`,
          ...duties.flatMap((one) => [
            `- ${one.duty}`,
            `  - プロジェクト: ${one.project}`,
            `  - 見るところ: ${one.where.replace(/\n/gu, " / ")}`,
          ]),
        ]),
    ``,
  ];
}
