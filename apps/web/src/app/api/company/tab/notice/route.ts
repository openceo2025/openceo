import {
  bodyOf,
  companyService,
  noteTabNotice,
  respond,
} from "@openceo/integration-company/server";

/**
 * An office tab on the PC says what became of a call it was left: shown, not
 * shown as the owner is looking, or could not be shown (CO-113). A call no
 * tab answers for goes out as a Windows notification.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async ({ viewer }) => {
    const body = await bodyOf(request);
    return {
      noted: viewer === "pc" && (await noteTabNotice(companyService(), body)),
    };
  });
}
