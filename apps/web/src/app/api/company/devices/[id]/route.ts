import {
  deviceRegistry,
  respond,
  ServiceRefusal,
} from "@openceo/integration-company/server";

/** Takes a phone back, from the PC (ADR 0057). */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(
    request,
    async () => {
      if (!(await deviceRegistry().revoke(id))) {
        throw new ServiceRefusal("その端末は見つかりません。", 404);
      }
      return { revoked: id };
    },
    "pc",
  );
}
