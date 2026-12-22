import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";
export async function POST(request: Request): Promise<Response> {
  return respond(request, async () =>
    companyService().setConversations(await bodyOf(request)),
  );
}
