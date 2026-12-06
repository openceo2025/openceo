import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Refuse an old R10 rather than silently starting a resident GPU model. */
export function r10OnDemandEnv(r10, env) {
  const lifecycle = join(r10, "src", "r10", "judge", "lifecycle.py");
  const server = join(r10, "src", "r10", "judge", "server.py");
  if (
    !existsSync(lifecycle) ||
    !existsSync(server) ||
    !readFileSync(server, "utf8").includes("OnDemandLlama")
  )
    throw new Error(
      "R10 needs the on-demand model lifecycle before company startup.",
    );
  return { ...env, R10_GPU_LIFECYCLE: "on-demand" };
}

/** The pet stays available, but its model is loaded only inside real work. */
export function startR10Pet(repository, env = process.env) {
  const r10 = env.OPENCEO_R10_DIR || join(dirname(repository), "r10");
  const entry = join(r10, "pet.py");
  if (!existsSync(entry) || !env.OPENCEO_PYTHON)
    throw new Error("R10 pet entrypoint or Python is missing.");
  const pet = spawn(env.OPENCEO_PYTHON, [entry], {
    cwd: r10,
    env: r10OnDemandEnv(r10, env),
    windowsHide: true,
    detached: true,
    stdio: "ignore",
  });
  pet.on("error", () =>
    process.stderr.write(
      "[r10] Pet startup failed; use the ordinary R10 entrypoint to inspect it.\n",
    ),
  );
  pet.unref();
  process.stdout.write(
    "[r10] The ordinary pet entrypoint was started; an existing pet is recalled rather than duplicated.\n",
  );
  return pet;
}

/** Keep an existing receiver; cold starts need Studio even when the pet is open. */
export async function ensureR10Studio(repository, env = process.env) {
  const r10 = env.OPENCEO_R10_DIR || join(dirname(repository), "r10");
  const entry = join(r10, "studio.py");
  const check = async () => {
    const reply = await globalThis.fetch(
      "http://127.0.0.1:18765/api/v1/publisher/capabilities",
      { signal: globalThis.AbortSignal.timeout(3000) },
    );
    if (!reply.ok)
      throw new Error("Existing R10 port returned an unexpected response.");
    const value = await reply.json();
    if (String(value.protocol_version) !== "1" || !value.platforms)
      throw new Error(
        "Existing R10 port is not the supported Publisher receiver.",
      );
    if (value.gpu_lifecycle !== "on-demand")
      throw new Error(
        "Existing R10 receiver uses the old resident model lifecycle; restart R10 explicitly to apply the update. It was not stopped.",
      );
    return true;
  };
  try {
    await check();
    process.stdout.write(
      "[r10] Existing Studio receiver is ready; it was not restarted.\n",
    );
    return;
  } catch (error) {
    if (error.cause?.code !== "ECONNREFUSED") throw error;
  }
  if (!existsSync(entry) || !env.OPENCEO_PYTHON)
    throw new Error("R10 Studio or Python is missing.");
  const studio = spawn(env.OPENCEO_PYTHON, [entry], {
    cwd: r10,
    env: r10OnDemandEnv(r10, env),
    windowsHide: true,
    detached: true,
    stdio: "ignore",
  });
  studio.on("error", () =>
    process.stderr.write("[r10] Studio startup failed.\n"),
  );
  studio.unref();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
    try {
      await check();
      process.stdout.write("[r10] Studio Publisher receiver is ready.\n");
      return;
    } catch (error) {
      if (error.cause?.code !== "ECONNREFUSED") throw error;
    }
  }
  throw new Error(
    "R10 Studio receiver did not become ready; no publication was attempted.",
  );
}
