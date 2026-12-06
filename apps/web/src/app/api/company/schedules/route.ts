import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner sets a schedule for an employee, once or again and again (ADR 0109). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().createSchedule(await bodyOf(request)),
  );
}
