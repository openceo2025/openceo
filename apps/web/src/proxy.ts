import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  addressedToThisMachine,
  mindAtlasGate,
} from "./client/mind-atlas-gate.ts";

/**
 * The gate in front of the rewrites.
 *
 * Next.js runs this before `next.config.ts` rewrites, which is the point: a
 * rewrite forwards every method, so the refusal has to happen first. The rules
 * live in `client/mind-atlas-gate.ts`, where they are tested; this file only
 * turns their answers into a response (ADR 0044). Neither rewrite is reached
 * from a phone on the Wi-Fi (ADR 0057).
 */
export function proxy(request: NextRequest): NextResponse {
  if (!addressedToThisMachine(request.headers.get("host"))) {
    return new NextResponse(null, { status: 403 });
  }
  const decision = mindAtlasGate(request.method, request.nextUrl.pathname);
  if (decision.allow) return NextResponse.next();
  return new NextResponse(null, {
    status: decision.status,
    headers: decision.status === 405 ? { allow: "GET, HEAD" } : {},
  });
}

export const config = {
  matcher: ["/api/mind-atlas/:path*", "/api/control/:path*"],
};
