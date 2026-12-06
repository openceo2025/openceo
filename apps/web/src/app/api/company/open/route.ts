import {
  bodyOf,
  companyService,
  respond,
  ServiceRefusal,
} from "@openceo/integration-company/server";

/**
 * The owner opens a path from a reply in Explorer (ADR 0085). Only from the
 * PC: a phone has no Explorer, and the PC's screen is not the phone's.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async ({ viewer }) => {
    if (viewer !== "pc") {
      throw new ServiceRefusal("フォルダを開けるのは PC からだけです。", 403);
    }
    return companyService().showPath(await bodyOf(request));
  });
}
