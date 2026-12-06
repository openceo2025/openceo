import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner sets how much an employee may do without asking (ADR 0078). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().setAccess(id, await bodyOf(request)),
  );
}
