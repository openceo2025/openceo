import {
  bodyOf,
  companyService,
  respond,
  requireConversationOwner,
} from "@openceo/integration-company/server";
export async function POST(request: Request): Promise<Response> {
  return respond(
    request,
    async () => {
      await requireConversationOwner(request);
      const body = await bodyOf(request);
      const company = companyService();
      const answer =
        body && typeof body === "object" && "on" in body
          ? await company.setConversations(body)
          : await company.ownerConversation(body);
      return Response.json(answer, {
        headers: { "cache-control": "private, no-store" },
      });
    },
    "pc",
  );
}
