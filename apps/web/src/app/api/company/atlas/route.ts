import { companyService, respond } from "@openceo/integration-company/server";

/** The owner says the notebook open in Mind Atlas now is the right one (ADR 0078). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () => companyService().acceptAtlas());
}
