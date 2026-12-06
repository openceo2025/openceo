import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner moves a piece of the room's furniture (ADR 0078). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().moveFurniture(await bodyOf(request)),
  );
}
