import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner books a restart of OpenCEO for when everybody's hands stop, or
 * takes it back (ADR 0150). Owner only, like every route answered by
 * `respond`.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().reserveRestart(await bodyOf(request)),
  );
}
