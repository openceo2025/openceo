import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner moves an employee to another room (ADR 0179). Owner only, like
 * every route answered by `respond`.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().moveToRoom(id, await bodyOf(request)),
  );
}
