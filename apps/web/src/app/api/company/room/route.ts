import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner makes the room longer or shorter by whole rooms (ADR 0149).
 * Owner only, like every route answered by `respond`.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setRoomSize(await bodyOf(request)),
  );
}
