import { deviceRegistry, respond } from "@openceo/integration-company/server";

/** The phones the owner paired, as the PC lists them (ADR 0057). */
export async function GET(request: Request): Promise<Response> {
  return respond(
    request,
    async () => ({ devices: await deviceRegistry().list() }),
    "pc",
  );
}
