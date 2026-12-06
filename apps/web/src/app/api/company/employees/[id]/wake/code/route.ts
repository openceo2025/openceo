import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The code Claude's sign-in page showed, which finishes waking. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () =>
    companyService().wakeWithCode(id, await bodyOf(request)),
  );
}
