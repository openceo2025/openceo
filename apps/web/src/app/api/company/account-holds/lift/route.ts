import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner passed an account's check and lifts its hold (ADR 0154). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().liftAccountHold(await bodyOf(request)),
  );
}
