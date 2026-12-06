import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner takes a schedule back (ADR 0085). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().cancelSchedule(await bodyOf(request)),
  );
}
