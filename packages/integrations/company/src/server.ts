import { localDuetGuide } from "./duet-guide.ts";
import { scopedRunTools } from "./scoped-tools.ts";
import { defaultToolProfiles, repositoryRoot } from "./default-tools.ts";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

import { FRONT_HEADER, onTunnel, phoneAddresses, placeOf } from "./access.ts";
import { IMAGE_CONTENT_TYPE } from "./images.ts";
import { AttentionWatch } from "./attention-watch.ts";
import {
  NtfyPush,
  WindowsToasts,
  type AttentionChannel,
} from "./attention-channels.ts";
import { HttpBridge, type BridgePort } from "./bridge.ts";
import { helpCliOptions } from "./cli-options.ts";
import { gitWorktrees } from "./handoff.ts";
import { HttpLocalModels, localServersFromEnv } from "./local-models.ts";
import {
  CallsLeftToTabs,
  PcTabs,
  pcChannel,
  tabNoticeFrom,
} from "./pc-tabs.ts";
import { qrSvg } from "./qr.ts";
import {
  DEVICE_COOKIE,
  DEVICE_SECONDS,
  DeviceRegistry,
  type DeviceView,
} from "./devices.ts";
import type { AttentionView, PairingView } from "./types.ts";
import { RecordedBridge, readRecording, type Recording } from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";
import { CompanyService, ServiceRefusal, type PreviewPort } from "./service.ts";
import { CompanyStore } from "./store.ts";
import { ProcessPublisher } from "./publisher.ts";
import { scriptRestart, type RestartPort } from "./restart.ts";
import { PublicationReviews } from "./publication-review.ts";
import { phoneCertificate, type PhoneCertificate } from "./phone.ts";
import { listening, PreviewFronts } from "./preview-front.ts";

export { CompanyService, ServiceRefusal } from "./service.ts";
export { CompanyStore } from "./store.ts";
export { HttpBridge, loopbackOrigin } from "./bridge.ts";
export { FRONT_HEADER, onTunnel, phoneAddresses, placeOf } from "./access.ts";
export type { BridgePort } from "./bridge.ts";
export type { AttentionView } from "./types.ts";
export { imageBodyOf, MAX_IMAGE_BYTES, MAX_IMAGES } from "./images.ts";
export { RecordedBridge } from "./recorded.ts";
export { DeviceRegistry } from "./devices.ts";
export type { DeviceView, Pairing } from "./devices.ts";

/**
 * The one company service this server process uses.
 *
 * Where things are is read from the environment once:
 *
 *   OPENCEO_DATA_DIR            the company's records (default ~/.openceo)
 *   OPENCEO_MIND_ATLAS_ORIGIN   the bridge (default http://127.0.0.1:8787)
 *   OPENCEO_CONSTITUTION_PATH   the constitution copied into each room
 *                               (default: docs/constitution-draft.md, found by
 *                               walking up from the working directory)
 *   OPENCEO_COMPANY_BRIDGE      `recorded` plays every conversation back from
 *                               recordings instead of reaching the bridge
 *                               (CO-003). Anything else, or nothing, is the
 *                               live bridge: a recording is never the default.
 *   OPENCEO_RECORDINGS_DIR      where `record-cli.ts` saved real recordings;
 *                               the hand-written ones are played without it
 *   OPENCEO_CHILD_MODE          `1` for the child's room (ADR 0091): one
 *                               Roblox folder, no company settings, and the
 *                               LAN may use it without pairing
 *
 * In recorded mode the company's records go to `recorded/` under the data
 * directory, so a rehearsal never writes into a real employee's memory.
 *
 * It is kept on `globalThis` because a development server may load this module
 * more than once, and two services would each think the other's conversations
 * were somebody else's.
 */
const KEY = Symbol.for("openceo.company.service");

export function companyService(options?: {
  readonly bridge?: BridgePort;
  readonly dataDir?: string;
}): CompanyService {
  const holder = globalThis as unknown as Record<
    symbol,
    CompanyService | undefined
  >;
  const existing = holder[KEY];
  if (existing && !options) return existing;
  const recorded =
    !options?.bridge &&
    process.env["OPENCEO_COMPANY_BRIDGE"]?.trim() === "recorded";
  const baseDir = options?.dataDir ?? dataDirectory();
  const dataDir = recorded ? join(baseDir, "recorded") : baseDir;
  const bridge =
    options?.bridge ??
    (recorded
      ? new RecordedBridge({
          recordings: recordingsFrom(
            process.env["OPENCEO_RECORDINGS_DIR"]?.trim() ?? "",
          ),
        })
      : new HttpBridge(
          process.env["OPENCEO_MIND_ATLAS_ORIGIN"]?.trim() ||
            "http://127.0.0.1:8787",
        ));
  const publicationReviews =
    !recorded && !childMode()
      ? new PublicationReviews(join(dataDir, "publication-reviews"), "default")
      : undefined;
  const service = new CompanyService({
    nativeConversations: process.env["OPENCEO_NATIVE_CONVERSATIONS"] === "1",
    manualConversations: true,
    ...(!childMode() && !options
      ? { localDuetGuide: localDuetGuide(repositoryRoot()) }
      : {}),
    pollMailboxes: true,
    ...(publicationReviews ? { publicationReviews } : {}),
    publisher:
      !recorded && !childMode() && process.env["OPENCEO_PUBLISHER_DIR"]?.trim()
        ? new ProcessPublisher(
            process.env["OPENCEO_PUBLISHER_DIR"]!.trim(),
            "python",
            publicationReviews?.publicKey,
          )
        : null,
    store: new CompanyStore(dataDir),
    bridge,
    constitution: readConstitution(),
    ...(!recorded && !childMode()
      ? {
          runTools: scopedRunTools(
            process.env["OPENCEO_RUN_TOOLS_FILE"]?.trim() ?? "",
            join(dataDir, "tool-measures"),
            (employee, project, root) =>
              defaultToolProfiles(employee, project, root, {
                repository: repositoryRoot(),
                data: baseDir,
                python: pythonHere(),
              }),
          ),
        }
      : {}),
    colleagueServer: recorded ? null : colleagueServer(),
    // What Claude Code and Codex list in `--help`, read once a start (ADR 0163).
    cliOptions: recorded || childMode() ? null : helpCliOptions,
    child: childMode(),
    // A screen an employee starts, on the owner's phone (ADR 0095). Not in
    // the child's room, whose employee makes games, not screens.
    previews: childMode() ? null : previewsOn(baseDir),
    // LM Studio and llama.cpp on this PC (ADR 0121); not in the child's room.
    localModels:
      recorded || childMode()
        ? null
        : new HttpLocalModels(localServersFromEnv(process.env)),
    // Restarts itself when the owner booked it (ADR 0150): on Windows, by
    // the same script an employee restarts it with.
    restarter: recorded || childMode() ? null : restarterHere(),
    // Git, to keep what a stopped run left in its own worktree (ADR 0153).
    worktrees: recorded || childMode() ? null : gitWorktrees,
  });
  if (!options) {
    holder[KEY] = service;
    if (!childMode()) void service.restoreDuet().catch(() => undefined);
    if (!childMode()) void service.restoreDot().catch(() => undefined);
    // Calls the owner from this process, whether or not a browser has the
    // office open (ADR 0102). Not in the child's room; OPENCEO_ATTENTION=0
    // turns it off.
    if (!childMode() && process.env["OPENCEO_ATTENTION"]?.trim() !== "0") {
      new AttentionWatch({
        calls: () => service.attentionCalls(),
        channels: () => attentionChannels(service),
        settle: (live) => sendOverdue(service, live),
        failed: (error) => {
          void service.diagnose(error).catch(() => undefined);
        },
      }).start();
    }
  }
  return service;
}

/** The restart script of this repository, where there is one (ADR 0150). */
function restarterHere(): RestartPort | null {
  if (process.platform !== "win32") return null;
  try {
    return scriptRestart(repositoryRoot());
  } catch {
    return null;
  }
}

/** The office on this PC, where a Windows notification takes the owner. */
function officeOnThisPc(): string {
  return `http://localhost:${String(portFrom("OPENCEO_WEB_PORT", 3000))}/`;
}

/** The office on the phone, where a push takes the owner; "" without one. */
function officeOnThePhone(): string {
  const port = process.env["OPENCEO_PHONE_PORT"]?.trim() ?? "";
  const first = lanAddresses()[0];
  return /^\d{1,5}$/u.test(port) && first ? `https://${first}:${port}/` : "";
}

const TABS_KEY = Symbol.for("openceo.company.pc-tabs");

/**
 * The office tabs on this PC that show notifications themselves, and the
 * calls left to them. On `globalThis`, like the service: each route may load
 * this module apart, and what a tab says must reach the watch (CO-113).
 */
function pcTabs(): {
  readonly tabs: PcTabs;
  readonly calls: CallsLeftToTabs;
} {
  const holder = globalThis as unknown as Record<
    symbol,
    { readonly tabs: PcTabs; readonly calls: CallsLeftToTabs } | undefined
  >;
  const existing = holder[TABS_KEY];
  if (existing) return existing;
  const tabs = new PcTabs();
  const made = { tabs, calls: new CallsLeftToTabs(tabs) };
  holder[TABS_KEY] = made;
  return made;
}

/**
 * An office tab on this PC asked, and it shows notifications itself
 * (CO-076). Its own notification brings that same tab back, in the browser
 * the owner uses; a Windows notification from this process would open a
 * new tab in Windows' default browser instead. Each tab says its own id,
 * so one closed does not hide another still open (CO-106).
 */
export function notePcTab(tab = ""): void {
  pcTabs().tabs.look(tab);
}

/** That tab was closed, or no longer notifies (CO-106). */
export function leavePcTab(tab: string): void {
  pcTabs().tabs.leave(tab);
}

/**
 * A tab says what became of a call (CO-113). What it could not show is kept
 * in the diagnostics, by the call's key and the browser's own reason.
 */
export async function noteTabNotice(
  service: CompanyService,
  body: unknown,
): Promise<boolean> {
  const notice = tabNoticeFrom(body);
  if (!notice) return false;
  pcTabs().calls.notice(notice.call, notice.outcome);
  if (notice.outcome === "failed")
    await service
      .diagnose(
        new Error(`attention.tab_failed:${notice.call}:${notice.reason}`),
      )
      .catch(() => undefined);
  return true;
}

/**
 * The calls left to the tabs that no tab will tell the owner of go out as
 * Windows notifications after all (CO-113), and why is kept in the
 * diagnostics. The owner may have turned the PC's off meanwhile.
 */
async function sendOverdue(
  service: CompanyService,
  live: ReadonlySet<string>,
): Promise<void> {
  const overdue = pcTabs().calls.overdue(live);
  if (overdue.length === 0) return;
  const settings = await service.attentionSettings();
  for (const { note, why } of overdue) {
    await service
      .diagnose(new Error(`attention.left_to_tab_${why}:${note.key}`))
      .catch(() => undefined);
    if (settings.pc && process.platform === "win32")
      await new WindowsToasts({ office: officeOnThisPc() })
        .send(note)
        .catch((error: unknown) => service.diagnose(error))
        .catch(() => undefined);
  }
}

/**
 * The channels the owner has on now (ADR 0102): Windows notifications on
 * Windows, which leave a call to an office tab on this PC while one calls
 * the owner itself (CO-076, CO-113), and the phone's pushes once the owner
 * has turned them on. `direct` is the Windows notification itself, tab or
 * no tab, for the owner to try it.
 */
export async function attentionChannels(
  service: CompanyService,
  options: { readonly direct?: boolean } = {},
): Promise<AttentionChannel[]> {
  const settings = await service.attentionSettings();
  const channels: AttentionChannel[] = [];
  if (settings.pc && process.platform === "win32") {
    const toast = new WindowsToasts({ office: officeOnThisPc() });
    const { tabs, calls } = pcTabs();
    channels.push(options.direct ? toast : pcChannel(toast, tabs, calls));
  }
  if (settings.ntfy) {
    const ntfy = settings.ntfy;
    channels.push(
      new NtfyPush({
        settings: async () => ntfy,
        click: officeOnThePhone,
      }),
    );
  }
  return channels;
}

export async function attentionView(
  service: CompanyService,
): Promise<AttentionView> {
  const settings = await service.attentionSettings();
  const link = settings.ntfy
    ? `${settings.ntfy.server.replace(/\/+$/u, "")}/${settings.ntfy.topic}`
    : "";
  return {
    pc: settings.pc,
    pcAvailable: process.platform === "win32",
    phone: settings.ntfy ? { ...settings.ntfy, link, qr: qrSvg(link) } : null,
  };
}

/**
 * Calls the owner once now, on every channel on, to see that it arrives. The
 * Windows notification is tried even with a tab open, which would otherwise
 * take the call and leave the test saying nothing of it (CO-113); the tab
 * tries its own.
 */
export async function testAttention(service: CompanyService): Promise<{
  readonly sent: readonly string[];
  readonly failed: readonly string[];
}> {
  const note = {
    key: "test:attention",
    kind: "approval" as const,
    title: "OpenCEO の通知のテストです",
    body: "これが見えていれば、社員が止まったときに知らせが届きます。",
    detail: "",
    employeeId: "",
    urgent: false,
    count: 1,
  };
  const sent: string[] = [];
  const failed: string[] = [];
  for (const channel of await attentionChannels(service, { direct: true })) {
    try {
      await channel.send(note);
      sent.push(channel.name);
    } catch (error) {
      failed.push(channel.name);
      await service.diagnose(error).catch(() => undefined);
    }
  }
  return { sent, failed };
}

/**
 * How screens employees start reach the owner's phone (ADR 0095): fronts on
 * the Wi-Fi with the phone front's certificate, for paired phones only.
 */
function previewsOn(baseDir: string): PreviewPort {
  const own = [
    portFrom("OPENCEO_WEB_PORT", 3000),
    portFrom("OPENCEO_PHONE_PORT", 3443),
    8787,
    5173,
  ];
  const pool = Array.from({ length: 20 }, (_, index) => 3450 + index);
  let certificate: PhoneCertificate | null = null;
  let fronts: PreviewFronts | null = null;
  const made = (): PreviewFronts =>
    (fronts ??= new PreviewFronts({
      certificate: () =>
        (certificate ??= phoneCertificate(
          join(baseDir, "tls"),
          phoneAddresses(networkInterfaces()),
        )),
      admit: async (cookie) =>
        (await deviceRegistry().deviceOf(cookieIn(cookie, DEVICE_COOKIE))) !==
        null,
      ports: pool,
      onError: (error) => {
        void companyService()
          .diagnose(error)
          .catch(() => undefined);
      },
    }));
  return {
    reserved: [...own, ...pool],
    listening,
    lanPort: (port) => made().lanPort(port),
  };
}

function portFrom(name: string, fallback: number): number {
  const value = Number(process.env[name]?.trim() || fallback);
  return Number.isInteger(value) ? value : fallback;
}

/** One cookie's value in a Cookie header, or null. */
function cookieIn(header: string, name: string): string | null {
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * The owner's button for a preview (ADR 0095): to the screen on the PC, or
 * to its front on the Wi-Fi from a phone. Refusals are a short page, not
 * JSON: the owner sees it in a tab of its own.
 */
export async function previewRedirect(
  request: Request,
  id: string,
): Promise<Response> {
  const access = await accessOf(request);
  if (access instanceof ServiceRefusal) return plainPage(access);
  try {
    const host = request.headers.get("host") ?? "";
    const hostname = host.replace(/:\d+$/u, "").replace(/^\[|\]$/gu, "");
    const to = await companyService().previewAddress(
      id,
      access.viewer,
      hostname,
    );
    return new Response(null, {
      status: 302,
      headers: { location: to, "cache-control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ServiceRefusal) return plainPage(error);
    await companyService()
      .diagnose(error)
      .catch(() => undefined);
    return plainPage(
      new ServiceRefusal("OpenCEO の内部でうまくいきませんでした。", 500),
    );
  }
}

/** One file of a report page, for the owner (ADR 0095). */
export async function reportResponse(
  request: Request,
  id: string,
  rest: string,
): Promise<Response> {
  const access = await accessOf(request);
  // A notification opens a decision's page by itself (ADR 0175): a browser
  // not paired yet is shown the way to the office, where it is paired.
  if (access instanceof SignInNeeded && rest === "") return signInPage(access);
  if (access instanceof ServiceRefusal) return plainPage(access);
  try {
    const served = await companyService().reportPage(id, rest);
    return new Response(
      typeof served.body === "string"
        ? served.body
        : new Blob([served.body as Uint8Array<ArrayBuffer>]),
      {
        status: served.status,
        headers: { "content-type": served.type, ...(served.headers ?? {}) },
      },
    );
  } catch (error) {
    await companyService()
      .diagnose(error)
      .catch(() => undefined);
    return plainPage(
      new ServiceRefusal("OpenCEO の内部でうまくいきませんでした。", 500),
    );
  }
}

function signInPage(error: SignInNeeded): Response {
  return new Response(
    `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OpenCEO</title></head><body style="font:16px/1.7 system-ui,sans-serif;margin:24px"><p>${error.message}</p><p><a href="/">OpenCEO を開いてつなぐ</a></p></body></html>`,
    {
      status: error.status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );
}

function plainPage(error: ServiceRefusal): Response {
  return new Response(error.message, {
    status: error.status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Where the owner's records are: OPENCEO_DATA_DIR, or ~/.openceo. */
function dataDirectory(): string {
  return process.env["OPENCEO_DATA_DIR"]?.trim() || join(homedir(), ".openceo");
}

/**
 * Whether this server is the child's room (ADR 0091). It is one environment
 * variable, set by `scripts/child.mjs`, and it changes what the service
 * refuses and who may open the office.
 */
export function childMode(): boolean {
  return process.env["OPENCEO_CHILD_MODE"]?.trim() === "1";
}

/**
 * The recordings to play: every readable one in `dir`, or the hand-written
 * ones when there are none. A file that is not a recording is skipped.
 */
export function recordingsFrom(dir: string): readonly Recording[] {
  if (!dir || !existsSync(dir)) return BUILT_IN_RECORDINGS;
  const found: Recording[] = [];
  let names: string[];
  try {
    names = readdirSync(dir).filter((one) => one.endsWith(".json"));
  } catch {
    return BUILT_IN_RECORDINGS;
  }
  for (const name of names.sort()) {
    try {
      const recording = readRecording(
        JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown,
      );
      if (recording) found.push(recording);
    } catch {
      continue;
    }
  }
  return found.length > 0 ? found : BUILT_IN_RECORDINGS;
}

/**
 * How a run starts the colleague tools (ADR 0063): node on the built
 * `colleague-mcp.js`, found by walking up from the working directory, and
 * this server's own address on this machine. Null when it is not built.
 */
function colleagueServer(): {
  command: string;
  args: string[];
  origin: string;
} | null {
  let dir = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    const script = join(
      dir,
      "packages",
      "integrations",
      "company",
      "dist",
      "colleague-mcp.js",
    );
    if (existsSync(script)) {
      const port =
        process.env["OPENCEO_WEB_PORT"]?.trim() ||
        process.env["PORT"]?.trim() ||
        "3000";
      return {
        command: process.execPath,
        args: [script],
        origin: `http://127.0.0.1:${/^\d{1,5}$/u.test(port) ? port : "3000"}`,
      };
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function readConstitution(): string | null {
  const configured = process.env["OPENCEO_CONSTITUTION_PATH"]?.trim();
  const candidates: string[] = configured ? [resolve(configured)] : [];
  let dir = process.cwd();
  for (let depth = 0; depth < 6; depth += 1) {
    candidates.push(join(dir, "docs", "constitution-draft.md"));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      return readFileSync(file, "utf8");
    } catch {
      continue;
    }
  }
  return null;
}

/** Who is asking: the PC running OpenCEO, or a phone the owner paired. */
export type Viewer = "pc" | "phone";

export interface Access {
  readonly viewer: Viewer;
  /** The paired phone, when the viewer is one. */
  readonly device: DeviceView | null;
}

/**
 * What a route lets in.
 *
 * - `owner` (the default): the PC, or a paired phone.
 * - `pc`: the PC only. Pairing a phone and taking one back are done there.
 * - `pairing`: anybody on the Wi-Fi, so a phone that is not paired yet can
 *   send the number the PC is showing.
 */
export type Admits = "owner" | "pc" | "pairing";

/**
 * What a route that changes something takes: JSON, or one image (CO-067).
 * Neither can be sent by a page on another site without asking first.
 */
export type Accepts = "json" | "image";

/** The host name in an origin, or "" when it is not one. */
function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return "";
  }
}

/** One cookie's value, or null. */
export function cookieOf(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/**
 * Who is asking, or why they may not (ADR 0049, ADR 0057).
 *
 * A conversation spends the owner's plan, so the company answers the owner
 * only:
 *
 * - The web server listens on this machine only. A request that did not come
 *   through the phone's HTTPS front came from this machine, and one addressed
 *   to this machine is the owner's, as it was before phones.
 * - A request that came through the front is from the Wi-Fi, whatever its
 *   Host says. It is the owner's only from a phone the owner paired, which
 *   carries the pairing's cookie. Anything addressed to a name is refused.
 * - Anything that changes something must come from this site's own page, as
 *   JSON. A page on another site can send a plain-text POST without asking; it
 *   cannot send JSON without asking, and it cannot claim this origin. The
 *   image route (CO-067) takes one image instead, under the same rule: no
 *   image type is one another site may send without asking either.
 */
export async function accessOf(
  request: Request,
  admits: Admits = "owner",
  accepts: Accepts = "json",
): Promise<Access | ServiceRefusal> {
  // The Host header, not `request.url`: Next.js rewrites the URL to the name
  // it was started with, so a request from the network still reads localhost.
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const addressed = placeOf(hostnameOf(`http://${host}`));
  const fromFront = request.headers.get(FRONT_HEADER) !== null;
  // Through the front, a request that names this machine is somebody on the
  // Wi-Fi pretending; the front refuses it too, and so does this.
  const place = fromFront && addressed !== "lan" ? null : addressed;
  if (place === null) {
    return new ServiceRefusal(
      "この会社は、OpenCEO を動かしている PC と、同じ Wi-Fi の社長の端末からだけ使えます。",
      403,
    );
  }
  // The child's room stays in the house (ADR 0091): not over the owner's
  // tunnel, which reaches this machine from anywhere (ADR 0099).
  if (
    place === "lan" &&
    childMode() &&
    onTunnel(hostnameOf(`http://${host}`))
  ) {
    return new ServiceRefusal(
      "子どもの部屋は、家の Wi-Fi の中からだけ開けます。",
      403,
    );
  }
  if (place === "lan" && admits === "pc") {
    return new ServiceRefusal(
      "これは OpenCEO を動かしている PC でだけできます。",
      403,
    );
  }
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const origin = request.headers.get("origin");
    const ours =
      place === "pc"
        ? origin === null || placeOf(hostnameOf(origin)) === "pc"
        : origin === `https://${host}` || origin === `http://${host}`;
    if (!ours) {
      return new ServiceRefusal(
        "ほかのページからの依頼は受け付けません。",
        403,
      );
    }
    const type = request.headers.get("content-type") ?? "";
    if (accepts === "image") {
      if (!IMAGE_CONTENT_TYPE.test(type)) {
        return new ServiceRefusal(
          "画像（PNG・JPEG・GIF・WebP）だけを添付できます。",
          415,
        );
      }
    } else if (!/^application\/json\b/iu.test(type)) {
      return new ServiceRefusal("JSON で送ってください。", 415);
    }
  }
  if (place === "pc") return { viewer: "pc", device: null };
  if (admits === "pairing") return { viewer: "phone", device: null };
  // The child's room has nothing to pair and nothing of the owner's to
  // protect: whoever opens it on the same Wi-Fi may use it, and only it
  // (ADR 0091). Its ports are separate from the company's.
  if (childMode()) return { viewer: "phone", device: null };
  const device = await deviceRegistry().deviceOf(
    cookieOf(request, DEVICE_COOKIE),
  );
  if (device === null) return new SignInNeeded();
  return { viewer: "phone", device };
}

/** A phone that has not been paired, or whose pairing was taken back. */
export class SignInNeeded extends ServiceRefusal {
  constructor() {
    super(
      "この端末は、まだ社長の端末としてつながっていません。PC のオフィスで、メニューの「スマホをつなぐ」を開いてください。",
      401,
    );
  }
}

/** Publication requires a paired owner even on loopback. */
export async function publicationOwner(request: Request): Promise<string> {
  const device = await deviceRegistry().deviceOf(
    cookieOf(request, DEVICE_COOKIE),
  );
  if (!device || !(await publicationDeviceIds).has(device.id))
    throw new ServiceRefusal(
      "公開の承認は、社長の確認済み端末から操作してください。",
      403,
    );
  return device.id;
}

/**
 * Turns a service call into a JSON response.
 *
 * The request is checked first (`accessOf`). A refusal is shown to the owner
 * as written. Anything else is reported as a failure without its internals,
 * which stay in the company's diagnostics file. A call that sets a cookie
 * returns its own `Response`.
 */
export async function respond(
  request: Request,
  run: (access: Access) => Promise<unknown>,
  admits: Admits = "owner",
  accepts: Accepts = "json",
): Promise<Response> {
  const access = await accessOf(request, admits, accepts);
  if (access instanceof ServiceRefusal) return refusal(access);
  try {
    const result = await run(access);
    if (result instanceof Response) return result;
    return await jsonAnswer(request, result);
  } catch (error) {
    if (error instanceof ServiceRefusal) return refusal(error);
    await companyService()
      .diagnose(error)
      .catch(() => undefined);
    return Response.json(
      { error: "OpenCEO の内部でうまくいきませんでした。" },
      { status: 500 },
    );
  }
}

/** Answers this size or larger go out gzipped when the browser takes it. */
export const GZIP_FROM_BYTES = 32 * 1024;

const gzipped = promisify(gzip);

/**
 * A JSON answer, gzipped when it is large and the browser says it takes
 * gzip (11/07 lag: the office's look was 4.8 MB on every poll, to the phone
 * too; gzipped it is about a fifth). Next.js does not compress these.
 */
export async function jsonAnswer(
  request: Request,
  result: unknown,
): Promise<Response> {
  const text = JSON.stringify(result);
  const bytes = Buffer.from(text, "utf8");
  const takes = (request.headers.get("accept-encoding") ?? "")
    .split(",")
    .some((one) => {
      const [name, ...params] = one.trim().toLowerCase().split(";");
      return (
        name === "gzip" &&
        !params.some((param) => /^\s*q\s*=\s*0(\.0*)?\s*$/u.test(param))
      );
    });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "cache-control": "no-store",
    vary: "accept-encoding",
  };
  if (!takes || bytes.length < GZIP_FROM_BYTES)
    return new Response(bytes, { headers });
  const packed = await gzipped(bytes);
  return new Response(packed, {
    headers: { ...headers, "content-encoding": "gzip" },
  });
}

function refusal(error: ServiceRefusal): Response {
  return Response.json(
    error instanceof SignInNeeded
      ? { error: error.message, signIn: true }
      : { error: error.message },
    { status: error.status, headers: { "cache-control": "no-store" } },
  );
}

const DEVICES_KEY = Symbol.for("openceo.company.devices");

// Freeze admitted identities before employee tools run. A local process cannot
// self-pair through the old loopback pairing API and then approve a publication.
// Newly paired devices join publication authority on an owner-controlled restart.
const publicationDeviceIds = deviceRegistry()
  .list()
  .then((devices) => new Set(devices.map((device) => device.id)));

/** The one register of paired phones this server process uses. */
export function deviceRegistry(): DeviceRegistry {
  const holder = globalThis as unknown as Record<
    symbol,
    DeviceRegistry | undefined
  >;
  const existing = holder[DEVICES_KEY];
  if (existing) return existing;
  const registry = new DeviceRegistry(dataDirectory());
  holder[DEVICES_KEY] = registry;
  return registry;
}

/**
 * Shows a pairing number, and where the phone should open OpenCEO.
 *
 * The phone opens the HTTPS front, whose port `office:phone` hands over as
 * OPENCEO_PHONE_PORT. Without it there is no front, and a number would lead
 * nowhere.
 */
export function startPairing(): PairingView {
  const port = process.env["OPENCEO_PHONE_PORT"]?.trim() ?? "";
  if (!/^\d{1,5}$/u.test(port)) {
    throw new ServiceRefusal(
      "スマホ用の入口が動いていません。PC で「corepack pnpm run office:phone」を起動してから、もう一度開いてください。",
      409,
    );
  }
  const addresses = lanAddresses().map(
    (address) => `https://${address}:${port}/`,
  );
  const pairing = deviceRegistry().startPairing();
  const first = addresses[0];
  const link = first === undefined ? "" : `${first}#pair=${pairing.code}`;
  // Inside the home and from outside over NetBird, each its own QR code, for
  // the owner to switch between (CO-077).
  const links = pairingLinks(addresses, pairing.code);
  return {
    ...pairing,
    addresses,
    link,
    qr: link ? qrSvg(link) : "",
    ...(links.length > 0 ? { links } : {}),
  };
}

/**
 * The first address on the home network and the first on the owner's
 * tunnel, each as a link with the number and its QR code (CO-077).
 */
export function pairingLinks(
  addresses: readonly string[],
  code: string,
): NonNullable<PairingView["links"]>[number][] {
  const out: NonNullable<PairingView["links"]>[number][] = [];
  for (const place of ["tunnel", "lan"] as const) {
    const address = addresses.find(
      (one) => onTunnel(new URL(one).hostname) === (place === "tunnel"),
    );
    if (!address) continue;
    const link = `${address}#pair=${code}`;
    out.push({ place, address, link, qr: qrSvg(link) });
  }
  return out;
}

/** This machine's private IPv4 addresses, the Wi-Fi's first. */
function lanAddresses(): string[] {
  return phoneAddresses(networkInterfaces());
}

/**
 * Pairs the phone that sent the PC's number, and gives it the cookie.
 *
 * HttpOnly so the page's own script never holds it; SameSite=Strict so no
 * other site's page sends it along; Secure because the phone comes over
 * HTTPS (ADR 0057).
 */
export async function pairPhone(request: Request): Promise<Response> {
  const body = (await bodyOf(request)) as { code?: unknown } | null;
  const result = await deviceRegistry().pair(
    body?.code,
    request.headers.get("user-agent"),
  );
  if (!result.ok) {
    throw new ServiceRefusal(
      result.reason === "wrong"
        ? "番号がちがいます。PC に出ている番号を確かめてください。"
        : "PC で番号が出ていないか、時間切れです。PC のメニューの「スマホをつなぐ」から、もう一度出してください。",
      403,
    );
  }
  return Response.json(
    { device: result.device },
    {
      headers: {
        "cache-control": "no-store",
        "set-cookie": `${DEVICE_COOKIE}=${result.token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${String(DEVICE_SECONDS)}`,
      },
    },
  );
}

/** Reads a JSON body without trusting it to be JSON. */
export async function bodyOf(
  request: Request,
  limit = 64_000,
): Promise<unknown> {
  const text = await request.text();
  if (text.length > limit)
    throw new ServiceRefusal("送られた内容が大きすぎます。", 413);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new ServiceRefusal("送られた内容を読めませんでした。");
  }
}

let python: string | undefined;

/**
 * Python for the adapters that need it (R10's memory, Desktop Task Memory's
 * knowledge), or "" on a PC without it, where those adapters are left out
 * (ADR 0152). Looked for once: Python installed later is found at the next
 * start.
 */
function pythonHere(): string {
  if (python !== undefined) return python;
  const named = process.env["OPENCEO_PYTHON"]?.trim();
  if (named) {
    python = named;
    return python;
  }
  try {
    python = execFileSync(
      "python",
      ["-c", "import sys; print(sys.executable)"],
      { encoding: "utf8", windowsHide: true, timeout: 10000 },
    ).trim();
  } catch {
    python = "";
  }
  return python;
}

/** Same-machine conversation access only. No publication or phone grant. */
export async function requireConversationOwner(request: Request) {
  const host = request.headers.get("host");
  const origin =
    "http://localhost:" + String(portFrom("OPENCEO_WEB_PORT", 3000));
  if (
    childMode() ||
    request.method !== "POST" ||
    host !== new URL(origin).host ||
    request.headers.get("origin") !== origin ||
    request.headers.get("sec-fetch-site") !== "same-origin" ||
    request.headers.get("x-openceo-owner") !== "conversations" ||
    request.headers.has("authorization") ||
    request.headers.has("forwarded") ||
    request.headers.has(FRONT_HEADER) ||
    (request.headers.has("x-forwarded-host") &&
      request.headers.get("x-forwarded-host") !== host) ||
    (request.headers.has("x-forwarded-for") &&
      !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
        request.headers.get("x-forwarded-for") ?? "",
      )) ||
    (await accessOf(request, "pc")) instanceof ServiceRefusal
  )
    throw new ServiceRefusal("会社PCのオフィスで操作してください。", 403);
}
