import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner says something to everybody, and everybody answers (ADR 0063). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().broadcast(await bodyOf(request)),
  );
}
