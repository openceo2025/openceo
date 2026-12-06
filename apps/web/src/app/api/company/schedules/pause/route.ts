import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner stops a schedule, or starts it again (ADR 0109). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().pauseSchedule(await bodyOf(request)),
  );
}
