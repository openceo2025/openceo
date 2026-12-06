import {
  companyService,
  notePcTab,
  respond,
} from "@openceo/integration-company/server";

/**
 * The company as the office sees it: who works here, what each of them is
 * doing, whether Mind Atlas can be reached, and whether the one looking is the
 * PC or a paired phone (ADR 0057). Read on every request.
 *
 * `?notify=1` is a tab that shows notifications itself: on the PC, OpenCEO
 * then leaves calling the owner to it, so a call brings that tab back
 * rather than opening a new one in another browser (CO-076). `tab` is the
 * tab's own id, so a tab closed does not hide one still open (CO-106).
 */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async ({ viewer }) => {
    const asked = new URL(request.url).searchParams;
    if (viewer === "pc" && asked.get("notify") === "1")
      notePcTab(asked.get("tab") ?? "");
    return { ...(await companyService().view()), viewer };
  });
}
