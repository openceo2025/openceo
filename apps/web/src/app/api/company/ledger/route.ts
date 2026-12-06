import { companyService, respond } from "@openceo/integration-company/server";

/** The company's ledgers, one per API (ADR 0065). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => ({
    ledgers: await companyService().ledgers(),
  }));
}
