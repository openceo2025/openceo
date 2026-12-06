import {
  companyService,
  respond,
  testAttention,
} from "@openceo/integration-company/server";

/** Sends one test call on every channel that is on (ADR 0102). */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () => await testAttention(companyService()));
}
