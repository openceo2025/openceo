import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The company's practices and proposals (ADR 0067). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().improvements());
}

/** The owner adopts or declines a proposal. */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().decideImprovement(await bodyOf(request)),
  );
}
