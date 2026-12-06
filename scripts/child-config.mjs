import path from "node:path";
import { homedir } from "node:os";

/**
 * Where the child's room lives and which ports it uses (ADR 0091).
 *
 * The ports are picked away from the company's own: 3000 (PC web), 3443 (the
 * phone's HTTPS front), 5173 (Mind Atlas) and 8787 (the bridge). Nothing
 * below is shared with the company: its own records, its own bridge, its own
 * build folder and its own Roblox folder.
 */
export const CHILD_PORTS = {
  /** The web server on this machine. */
  web: 3100,
  /** The HTTPS front on the Wi-Fi, for the child's phone or tablet. */
  phone: 3543,
  /** The child's own Mind Atlas bridge (agent runs only; no notebook). */
  bridge: 8888,
};

/** The office builds into its own folder, never over the company's. */
export const CHILD_NEXT_DIST = ".next-child";

export function childConfig() {
  return {
    dataDir:
      process.env.OPENCEO_CHILD_DATA_DIR?.trim() ||
      path.join(homedir(), ".openceo-child"),
    workspace:
      process.env.OPENCEO_CHILD_WORKSPACE?.trim() ||
      path.join(homedir(), "OpenCEO-Child", "Roblox"),
    webPort: CHILD_PORTS.web,
    phonePort: CHILD_PORTS.phone,
    bridgePort: CHILD_PORTS.bridge,
  };
}
