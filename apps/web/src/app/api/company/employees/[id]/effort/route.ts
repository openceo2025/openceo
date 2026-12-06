import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner sets how hard an employee thinks (ADR 0080). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().setEffort(id, await bodyOf(request)),
  );
}
