import { companyService, respond } from "@openceo/integration-company/server";

/** The owner stops what an employee is doing, at once (ADR 0114). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () => companyService().stop(id));
}
