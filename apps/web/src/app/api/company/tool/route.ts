import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The company tools beyond talking: projects, assigning work, and the
 * company's practices. Only on this machine, and only with an employee run's
 * token (ADR 0066, ADR 0067).
 */
export async function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () =>
      companyService().useTool(
        request.headers.get("x-openceo-run-token"),
        await bodyOf(request),
      ),
    "pc",
  );
}
