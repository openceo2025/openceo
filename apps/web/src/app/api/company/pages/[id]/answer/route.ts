import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner presses an answer on a report page (ADR 0095). The same answer
 * of the same page is sent to the employee once (ADR 0171).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().answerPage(id, await bodyOf(request)),
  );
}
