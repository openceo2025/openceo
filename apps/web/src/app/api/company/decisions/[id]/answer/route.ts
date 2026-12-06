import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner answers a decision an employee asked for (ADR 0153). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().answerDecision(id, await bodyOf(request)),
  );
}
