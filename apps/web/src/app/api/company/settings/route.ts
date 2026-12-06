import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner sets where new projects are made (ADR 0086). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setProjectsRoot(await bodyOf(request)),
  );
}
