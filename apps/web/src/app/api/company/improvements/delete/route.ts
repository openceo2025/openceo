import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner deletes from the retrospective (ADR 0079). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().deleteImprovement(await bodyOf(request)),
  );
}
