import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner's teams, with everybody who can be put in one (ADR 0111). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().teams());
}

/** The owner saves them from the organization screen (ADR 0111). */
export async function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().saveTeams(await bodyOf(request, 512 * 1024)),
  );
}
