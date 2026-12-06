import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner turns on or off OpenCEO pressing 許可する for them on every
 * request (ADR 0147). Owner only, like every route answered by `respond`.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setAutoApprove(await bodyOf(request)),
  );
}
