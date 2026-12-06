import { reportResponse } from "@openceo/integration-company/server";

/**
 * An employee's report page and what is beside it (ADR 0095). Opened as
 * /report/<id>/, so the page's own relative links find its pictures.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; path?: string[] }> },
): Promise<Response> {
  const { id, path } = await params;
  return reportResponse(
    request,
    id,
    (path ?? []).map((part) => encodeURIComponent(part)).join("/"),
  );
}
