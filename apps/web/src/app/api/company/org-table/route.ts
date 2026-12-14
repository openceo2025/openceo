import { ORG_LIMITS } from "@openceo/integration-company";
import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner's organization table, made from the role tree until first saved (ADR 0108). */
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().orgTable());
}

/** The owner saves it. No employee tool writes it (ADR 0108). */
export async function PUT(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().saveOrgTable(
      // The table, with room for what wraps it.
      await bodyOf(request, ORG_LIMITS.bytes + 1024),
    ),
  );
}

/** Only the owner can preview and confirm links on a saved sheet. */
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().linkOrgRows(await bodyOf(request)),
  );
}
