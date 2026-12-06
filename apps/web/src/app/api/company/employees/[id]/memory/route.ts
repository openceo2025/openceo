import { companyService, respond } from "@openceo/integration-company/server";

/** The newest part of somebody's memory, oldest first. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, () => companyService().memory(id));
}
