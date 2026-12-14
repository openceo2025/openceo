import { companyService, respond } from "@openceo/integration-company/server";

/** Every agency's models at once, for the 図鑑 (ADR 0158). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().modelCatalogue());
}
