import { previewRedirect } from "@openceo/integration-company/server";

/** The owner's button for an employee's screen (ADR 0095). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return previewRedirect(request, id);
}
