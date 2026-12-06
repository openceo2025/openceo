import { respond, startPairing } from "@openceo/integration-company/server";

/**
 * Shows a number for pairing a phone (ADR 0057). Only on the PC: a number shown
 * on the phone that wants it would prove nothing.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () => startPairing(), "pc");
}
