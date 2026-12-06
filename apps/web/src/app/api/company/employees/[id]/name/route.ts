import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner renames an employee (ADR 0078). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().rename(id, await bodyOf(request)),
  );
}
