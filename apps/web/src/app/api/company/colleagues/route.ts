import { companyService, respond } from "@openceo/integration-company/server";

/**
 * The colleague tools ask who else works here. Only on this machine, and only
 * with an employee run's token (ADR 0063).
 */
export async function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => {
      const token = request.headers.get("x-openceo-run-token");
      const colleagues = await companyService().colleagues(token);
      // How every room is, for whoever is at the lobby's counter (ADR 0179).
      const rooms = await companyService().roomsNow(token);
      return { colleagues, ...(rooms ? { rooms } : {}) };
    },
    "pc",
  );
}
