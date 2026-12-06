import { pairPhone, respond } from "@openceo/integration-company/server";

/**
 * A phone sends the number the PC is showing and becomes the owner's
 * (ADR 0057). Open to the Wi-Fi, because the phone is not the owner's yet; the
 * number is what decides.
 */
export async function POST(request: Request): Promise<Response> {
  return respond(request, () => pairPhone(request), "pairing");
}
