import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner marks a project a shared foundation, or not (ADR 0095). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setProjectShared(await bodyOf(request)),
  );
}
