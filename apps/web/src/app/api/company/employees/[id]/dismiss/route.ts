import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner lets an employee go (ADR 0080). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().dismiss(id, await bodyOf(request)),
  );
}
