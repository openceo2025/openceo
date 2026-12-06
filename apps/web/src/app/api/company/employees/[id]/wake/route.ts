import { companyService, respond } from "@openceo/integration-company/server";

/**
 * Wakes a fallen employee: starts signing Claude Code in again and returns
 * the sign-in page for the owner to open.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, () => companyService().wake(id));
}
