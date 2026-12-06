import { companyService, respond } from "@openceo/integration-company/server";

/** The models somebody from an agency may run on (ADR 0079). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().modelChoices({
      agency: new URL(request.url).searchParams.get("agency"),
    }),
  );
}
