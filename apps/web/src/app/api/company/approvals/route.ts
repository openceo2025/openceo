import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner's decision on one request for approval, with the fingerprint of
 * what the owner was shown (ADR 0064).
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().decide(await bodyOf(request)),
  );
}
