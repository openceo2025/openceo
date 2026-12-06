import { companyService, respond } from "@openceo/integration-company/server";

/**
 * The colleague tools ask who else works here. Only on this machine, and only
 * with an employee run's token (ADR 0063).
 */
export async function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => ({
      colleagues: await companyService().colleagues(
        request.headers.get("x-openceo-run-token"),
      ),
    }),
    "pc",
  );
}
