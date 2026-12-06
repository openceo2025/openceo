import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner read a reply, on whichever device (ADR 0083). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().markSeen(await bodyOf(request)),
  );
}
