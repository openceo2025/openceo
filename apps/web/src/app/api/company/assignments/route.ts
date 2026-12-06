import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner puts somebody on a project, or takes them off (ADR 0080). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setAssignment(await bodyOf(request)),
  );
}
