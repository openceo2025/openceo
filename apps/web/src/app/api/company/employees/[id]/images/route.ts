import {
  companyService,
  imageBodyOf,
  respond,
} from "@openceo/integration-company/server";

/**
 * The owner attaches an image to what they will say to an employee (CO-067).
 *
 * One image per request, as its own bytes, through the same check as every
 * other route: the PC or a paired phone, from this site's own page. The
 * answer is the name the next message carries; the image stays in the
 * company's data and is never logged.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return respond(
    request,
    async () =>
      await companyService().addImage(
        id,
        request.headers.get("content-type") ?? "",
        await imageBodyOf(request),
      ),
    "owner",
    "image",
  );
}
