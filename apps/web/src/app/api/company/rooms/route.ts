import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner makes a room of the company (ADR 0179). Owner only, like
 * every route answered by `respond`.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().makeRoom(await bodyOf(request)),
  );
}
