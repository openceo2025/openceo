import type { NextConfig } from "next";

/**
 * The build is deliberately plain.
 *
 * No service worker, no caching strategy, no image domains. Each of those is a
 * decision with its own failure modes.
 *
 * Linting is not configured here either. Next 16 removed the option, and the
 * repository already runs one ESLint over every package with one configuration
 * from `pnpm run gate`; two lint passes with two configurations disagree
 * eventually, and the one nobody watches wins.
 *
 * There are two sets of rewrites, and both exist so the browser can read a
 * local service without CORS.
 *
 * `/api/control/*` goes to the Control Plane (`RT-003`), which makes the event
 * stream same-origin: no preflight, no `access-control-allow-origin` on an
 * endpoint that carries a tenant's activity.
 *
 * `/api/mind-atlas/*` goes to a Mind Atlas bridge on this machine (ADR 0044).
 * Only three paths are forwarded — the run list, one run, and one run's events
 * — and `src/proxy.ts` refuses every method but GET before a rewrite happens,
 * because a rewrite forwards whatever method it is given.
 *
 * Nothing is rewritten unless its origin is set. An absent origin means that
 * source is not there, and the office says so.
 */

const stripped = (origin: string): string => origin.replace(/\/+$/, "");

/**
 * The bridge runs shell commands, so it is only ever reached on this machine.
 * A remote origin is refused at startup rather than proxied: an office pointed
 * at somebody else's bridge would read their runs.
 */
function mindAtlasOrigin(): string | null {
  const origin = process.env["OPENCEO_MIND_ATLAS_ORIGIN"]?.trim();
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error("OPENCEO_MIND_ATLAS_ORIGIN is not a URL.");
  }
  const loopback =
    url.hostname === "127.0.0.1" ||
    url.hostname === "localhost" ||
    url.hostname === "[::1]";
  if (!loopback || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(
      "OPENCEO_MIND_ATLAS_ORIGIN must be an http(s) origin on this machine (127.0.0.1, localhost, or [::1]).",
    );
  }
  return stripped(`${url.protocol}//${url.host}`);
}

/**
 * Where a build goes. The office the owner runs (`office:phone`) builds and
 * serves its own folder, so a build for checks (`pnpm run gate`) never
 * replaces the files a running office is serving: that left the page asking
 * for scripts that were gone.
 */
function distDir(): string {
  const dir = process.env["OPENCEO_NEXT_DIST"]?.trim();
  if (!dir) return ".next";
  if (!/^\.next(?:-[a-z]+)?$/u.test(dir)) {
    throw new Error("OPENCEO_NEXT_DIST must be .next or .next-<name>.");
  }
  return dir;
}

const config: NextConfig = {
  reactStrictMode: true,
  distDir: distDir(),
  async rewrites() {
    const rules: { source: string; destination: string }[] = [];

    const control = process.env["OPENCEO_CONTROL_ORIGIN"]?.trim();
    if (control) {
      rules.push({
        source: "/api/control/:path*",
        destination: `${stripped(control)}/:path*`,
      });
    }

    const atlas = mindAtlasOrigin();
    if (atlas) {
      rules.push(
        {
          source: "/api/mind-atlas/agent-runs",
          destination: `${atlas}/api/agent-runs`,
        },
        {
          source: "/api/mind-atlas/agent-runs/:runId",
          destination: `${atlas}/api/agent-runs/:runId`,
        },
        {
          source: "/api/mind-atlas/agent-runs/:runId/events",
          destination: `${atlas}/api/agent-runs/:runId/events`,
        },
      );
    }

    return rules;
  },
};

export default config;
