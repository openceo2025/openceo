import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner gives a room another name (ADR 0179). Owner only, like
 * every route answered by `respond`.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().renameRoom(id, await bodyOf(request)),
  );
}
