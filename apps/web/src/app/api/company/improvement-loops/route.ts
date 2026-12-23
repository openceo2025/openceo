import { companyService, respond } from "@openceo/integration-company/server";

/**
 * The three improvement loops side by side: the tools' versions and the
 * trials of newer models, each poster's templates, and the accounts with
 * their KPIs (ADR 0181). The owner's screen, not an employee tool.
 */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().improvementView());
}
