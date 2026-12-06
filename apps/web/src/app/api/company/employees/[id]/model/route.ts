import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner changes the model an employee runs on (ADR 0079). */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return respond(request, async () =>
    companyService().setModel(id, await bodyOf(request)),
  );
}
