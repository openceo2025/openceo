import { after } from "next/server";

import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/** The owner asks an employee to work in a project (ADR 0064). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () => {
    const { turn, done } = await companyService().work(
      id,
      await bodyOf(request),
    );
    after(() => done);
    return turn;
  });
}
