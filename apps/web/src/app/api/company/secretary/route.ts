import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner names a secretary, or nobody (ADR 0066). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setSecretary(await bodyOf(request)),
  );
}
