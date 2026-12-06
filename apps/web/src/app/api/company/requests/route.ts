import { companyService, respond } from "@openceo/integration-company/server";

/** What the owner asked of whom, and what became of it (CO-093, ADR 0116). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().requestsView());
}
