import process from "node:process";
import { loadConfiguration } from "@openceo/config";
import { buildDevelopmentServer } from "./development.ts";

/**
 * The composition root for local development.
 *
 * Everything it wires lives in `development.ts`, which is tested. This file
 * does two things nothing else can do for it: it loads the configuration, and
 * it binds a socket. Configuration is loaded first, because an invalid
 * environment must stop the process rather than produce a half-wired server
 * that answers health checks.
 */

const HOST = "127.0.0.1";
const PORT = 3001;

async function main(): Promise<void> {
  const configuration = loadConfiguration(process.env);
  const server = buildDevelopmentServer({
    configuration,
    release: "development",
  });

  // Bound to the loopback interface on purpose. This build has no
  // authentication, so it must not be reachable from another machine.
  await server.app.listen({ host: HOST, port: PORT });

  // One run, so a browser that connects has something to show. Started after
  // the socket is listening: a run whose events were all published before
  // anybody could subscribe would rely on replay to be visible at all, and
  // relying on replay silently is how a broken replay goes unnoticed.
  const runId = await server.start();
  server.app.log.info(
    { runId, companyId: "company_demo_01", projectId: "project_demo_01" },
    "development run started",
  );

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void server.close().then(() => process.exit(0));
    });
  }
}

await main();
