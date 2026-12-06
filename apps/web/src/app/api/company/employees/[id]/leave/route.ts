import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner puts an employee on leave, or back (ADR 0080). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().setLeave(id, await bodyOf(request)),
  );
}
