import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner turns the automatic retrospective on or off (ADR 0078). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setRetrospectiveAuto(await bodyOf(request)),
  );
}
