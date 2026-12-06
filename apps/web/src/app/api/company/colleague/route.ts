import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * One employee asks another and waits for the answer. Only on this machine,
 * and only with an employee run's token (ADR 0063).
 */
export const maxDuration = 1800;

export async function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () =>
      companyService().askColleague(
        request.headers.get("x-openceo-run-token"),
        await bodyOf(request),
      ),
    "pc",
  );
}
