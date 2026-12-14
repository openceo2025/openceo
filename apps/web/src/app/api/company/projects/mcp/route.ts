import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner says which MCP servers a project's work does not get (ADR 0168). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setProjectMcp(await bodyOf(request)),
  );
}
