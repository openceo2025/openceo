import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner makes somebody an autonomous employee, sets them back to a
 * waiting one, or changes how they are woken (ADR 0153).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().setAutonomy(id, await bodyOf(request)),
  );
}
