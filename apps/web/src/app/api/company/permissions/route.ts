import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** Every employee against every permission, and the schedules (ADR 0109). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().permissionsView());
}

/**
 * The owner sets one permission of one employee (ADR 0109). No employee tool
 * reaches this; the company's conversation says what changed, and from where.
 */
export async function PUT(request: Request): Promise<Response> {
  return respond(request, async (access) =>
    companyService().setPermission(
      await bodyOf(request),
      access.viewer === "pc"
        ? "PC"
        : `スマホ（${access.device?.label ?? "社長の端末"}）`,
    ),
  );
}
