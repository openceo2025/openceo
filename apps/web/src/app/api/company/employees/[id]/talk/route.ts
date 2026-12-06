import { after } from "next/server";

import {
  bodyOf,
  companyService,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner says something to an employee.
 *
 * Answers as soon as the run has started. The reply is followed after the
 * response has gone, so the office can keep walking while somebody thinks.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(request, async () => {
    const body = await bodyOf(request);
    // What the owner says is said to the employee; asking to post in it is
    // the approval (ADR 0100). There is no separate decision to intercept.
    const { turn, done } = await companyService().talk(id, body);
    after(() => done);
    return turn;
  });
}
