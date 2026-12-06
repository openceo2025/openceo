import { companyService, respond } from "@openceo/integration-company/server";

/** The company's conversation, newest last (ADR 0063). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => ({
    entries: await companyService().conversation(),
  }));
}
