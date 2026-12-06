import { companyService, respond } from "@openceo/integration-company/server";
export async function GET(request: Request): Promise<Response> {
  return respond(request, async () => companyService().coordinationView());
}
