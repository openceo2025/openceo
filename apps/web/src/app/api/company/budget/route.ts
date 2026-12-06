import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner's budget for an API, from now on (ADR 0061). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setApiBudget(await bodyOf(request)),
  );
}
