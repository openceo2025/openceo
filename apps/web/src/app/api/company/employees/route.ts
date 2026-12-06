import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** Hires somebody: a name and a look the owner chose, an agency, a tool. */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().hire(await bodyOf(request)),
  );
}
