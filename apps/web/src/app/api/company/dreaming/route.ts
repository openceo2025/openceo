import { companyService, respond } from "@openceo/integration-company/server";

/**
 * What each posting employee remembers: KPI, principles and whether a
 * consolidation is due (ADR 0131). The owner's screen, not an employee tool.
 */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().dreamingView());
}
