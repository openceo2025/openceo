import {
  attentionView,
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * How the owner is called when somebody waits (ADR 0102): Windows
 * notifications on the PC, and pushes to the phone through ntfy. Read and
 * changed from the PC or a paired phone only, like every other route. The
 * ntfy topic is the key to the phone: it is shown here and nowhere else.
 */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => await attentionView(companyService()));
}

export async function POST(request: Request): Promise<Response> {
  return respond(request, async () => {
    await companyService().setAttention(await bodyOf(request));
    return await attentionView(companyService());
  });
}
