import {
  bodyOf,
  leavePcTab,
  respond,
} from "@openceo/integration-company/server";

/**
 * An office tab on the PC is closing (CO-106). Until it said so, OpenCEO
 * left calling the owner to it; from now on, Windows notifications call the
 * owner again, unless another tab is still open.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async ({ viewer }) => {
    const body = await bodyOf(request);
    const tab =
      body && typeof body === "object" && "tab" in body
        ? String((body as { tab: unknown }).tab)
        : "";
    if (viewer === "pc" && tab) leavePcTab(tab);
    return { left: viewer === "pc" && tab !== "" };
  });
}
