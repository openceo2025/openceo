import { companyService, respond } from "@openceo/integration-company/server";

/** One exchange, while the reply is still coming and after. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, () => companyService().turn(id));
}
