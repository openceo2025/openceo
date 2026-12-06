import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner sets an employee's role and reporting line (ADR 0062). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().setRole(id, await bodyOf(request)),
  );
}
