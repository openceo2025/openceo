import { companyService, respond } from "@openceo/integration-company/server";

/** The owner read a morning or evening report (ADR 0153). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () => companyService().readDigest(id));
}
