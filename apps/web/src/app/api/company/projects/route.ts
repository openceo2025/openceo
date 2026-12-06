import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner adds a project: a folder on this PC and its Mind Atlas card (ADR 0064). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().addProject(await bodyOf(request)),
  );
}
