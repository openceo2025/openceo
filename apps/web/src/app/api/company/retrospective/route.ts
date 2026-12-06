import { companyService, respond } from "@openceo/integration-company/server";

/** The owner asks the secretary to look back now (ADR 0067). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    const { turn } = await companyService().retrospect();
    return turn;
  });
}
