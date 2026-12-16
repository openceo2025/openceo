/**
 * Where a call reaches the owner (ADR 0102), beside the office's own
 * browser notifications:
 *
 * - The PC: a Windows notification, bottom right, as Codex's and Claude's
 *   desktop apps show them, from the OpenCEO process itself, so it shows
 *   whether or not a browser has the office open. An urgent one stays on
 *   the screen until the owner answers it.
 * - The phone: a push through ntfy, which the owner turns on and subscribes
 *   to in the ntfy app. The phone shows it at the top of the screen and
 *   vibrates, even with the browser closed or the screen off.
 *
 * Neither says anything of the work itself: a name and what they wait for.
 */

import { spawn } from "node:child_process";

import { callPage, type AttentionNote } from "./attention.ts";

export interface AttentionChannel {
  readonly name: string;
  send(note: AttentionNote): Promise<void>;
}

/**
 * The office's address with the call in it (CO-076): the office opens the
 * talk the call is about. A decision goes straight to the page it is
 * answered on (ADR 0175). "" stays "".
 */
export function callLink(office: string, note: AttentionNote): string {
  if (!office) return "";
  const page = callPage(note.key);
  if (page) return new URL(page, office).href;
  const at = office.split("#")[0] ?? office;
  return `${at}#call=${encodeURIComponent(note.key)}`;
}

// --------------------------------------------------------------- the PC

/** PowerShell's own app id: a toast needs one, and it is on every Windows. */
const POWERSHELL_APP_ID =
  "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

function xml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** A string as PowerShell reads it between single quotes. */
function quoted(text: string): string {
  return `'${text.replaceAll("'", "''")}'`;
}

/**
 * The toast, as Windows reads it. Touching it opens the office. An urgent
 * one is a reminder: it stays until dismissed, with its sound.
 */
export function toastXml(note: AttentionNote, office: string): string {
  // Opening it opens this call's talk in the office (CO-076).
  const open = xml(callLink(office, note));
  return [
    `<toast launch="${open}" activationType="protocol"${note.urgent ? ' scenario="reminder"' : ""}>`,
    `<visual><binding template="ToastGeneric">`,
    `<text>${xml(note.title)}</text>`,
    `<text>${xml(note.body)}</text>`,
    // The owner's words stay on this PC (INV-017).
    note.detail ? `<text>${xml(note.detail)}</text>` : "",
    `</binding></visual>`,
    note.urgent
      ? `<audio src="ms-winsoundevent:Notification.Reminder"/>`
      : `<audio src="ms-winsoundevent:Notification.Default"/>`,
    `<actions><action content="${note.kind === "decision" ? "判断ページを開く" : "オフィスを開く"}" activationType="protocol" arguments="${open}"/></actions>`,
    `</toast>`,
  ].join("");
}

/** The PowerShell that shows a toast; Windows PowerShell 5.1 reads it. */
export function toastScript(note: AttentionNote, office: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null",
    "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null",
    "$doc = New-Object Windows.Data.Xml.Dom.XmlDocument",
    `$doc.LoadXml(${quoted(toastXml(note, office))})`,
    "$toast = New-Object Windows.UI.Notifications.ToastNotification $doc",
    // One per call: a reminder replaces the call's earlier toast.
    `$toast.Tag = ${quoted(note.key.slice(0, 60))}`,
    "$toast.Group = 'openceo'",
    "$toast.Priority = [Windows.UI.Notifications.ToastNotificationPriority]::High",
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(${quoted(POWERSHELL_APP_ID)}).Show($toast)`,
  ].join("\n");
}

/** Runs a program to its end; what it said is not kept. */
export type Runner = (
  command: string,
  args: readonly string[],
) => Promise<{ readonly code: number | null }>;

const run: Runner = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("exit", (code) => resolve({ code }));
  });

/** Windows notifications from this process. Nothing elsewhere. */
export class WindowsToasts implements AttentionChannel {
  readonly name = "pc";
  private readonly office: string;
  private readonly runner: Runner;

  constructor(options: { readonly office: string; readonly runner?: Runner }) {
    this.office = options.office;
    this.runner = options.runner ?? run;
  }

  async send(note: AttentionNote): Promise<void> {
    // -EncodedCommand is UTF-16LE in base64: no quoting by any shell.
    const encoded = Buffer.from(
      toastScript(note, this.office),
      "utf16le",
    ).toString("base64");
    const { code } = await this.runner("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-WindowStyle",
      "Hidden",
      "-EncodedCommand",
      encoded,
    ]);
    if (code !== 0) throw new Error(`attention.toast_failed:${String(code)}`);
  }
}

// ------------------------------------------------------------ the phone

export interface NtfySettings {
  /** The ntfy server, `https://ntfy.sh` unless the owner runs their own. */
  readonly server: string;
  /** The topic the phone subscribes to. Long and random: it is the key. */
  readonly topic: string;
}

export const NTFY_SERVER = "https://ntfy.sh";

/** How the owner is called, as they set it (ADR 0102). */
export interface AttentionSettings {
  /** Windows notifications from the OpenCEO process. */
  readonly pc: boolean;
  /** Pushes to the phone through ntfy; null while off. */
  readonly ntfy: NtfySettings | null;
}

export const DEFAULT_ATTENTION: AttentionSettings = { pc: true, ntfy: null };

/** Settings as stored, checked: anything odd is the default. */
export function attentionSettingsFrom(raw: unknown): AttentionSettings {
  const value = (raw ?? {}) as Record<string, unknown>;
  const ntfy = (value["ntfy"] ?? null) as Record<string, unknown> | null;
  return {
    pc: value["pc"] !== false,
    ntfy:
      ntfy && isNtfyServer(ntfy["server"]) && isNtfyTopic(ntfy["topic"])
        ? { server: ntfy["server"], topic: ntfy["topic"] }
        : null,
  };
}

const TOPIC = /^[A-Za-z0-9_-]{24,64}$/u;

export function isNtfyTopic(value: unknown): value is string {
  return typeof value === "string" && TOPIC.test(value);
}

/** Only an https server, or http on this machine for one run at home. */
export function isNtfyServer(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return false;
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

/**
 * The message, as ntfy's publish-as-JSON takes it. Priority 5 (max) for an
 * urgent call, which the ntfy app shows over other apps with a long
 * vibration; 4 for one that waits for an answer; 3 for a reply and for a
 * morning or evening report, which nobody is stopped for (ADR 0153).
 */
export function ntfyMessage(
  note: AttentionNote,
  settings: NtfySettings,
  click: string,
): Record<string, unknown> {
  return {
    topic: settings.topic,
    title: note.title,
    message: note.body,
    priority: note.urgent
      ? 5
      : note.kind === "reply" || note.kind === "digest"
        ? 3
        : 4,
    tags: [note.urgent ? "rotating_light" : "bell"],
    ...(click ? { click: callLink(click, note) } : {}),
  };
}

export type Fetcher = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ readonly ok: boolean; readonly status: number }>;

/** Pushes to the owner's phone through ntfy. */
export class NtfyPush implements AttentionChannel {
  readonly name = "phone";
  private readonly settings: () => Promise<NtfySettings | null>;
  private readonly click: () => string;
  private readonly fetcher: Fetcher;

  constructor(options: {
    readonly settings: () => Promise<NtfySettings | null>;
    /** Where touching it goes: the office on the phone, or "". */
    readonly click: () => string;
    readonly fetcher?: Fetcher;
  }) {
    this.settings = options.settings;
    this.click = options.click;
    this.fetcher =
      options.fetcher ??
      ((url, init) =>
        fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }));
  }

  async send(note: AttentionNote): Promise<void> {
    const settings = await this.settings();
    if (!settings) return;
    const answer = await this.fetcher(settings.server.replace(/\/+$/u, ""), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(ntfyMessage(note, settings, this.click())),
    });
    // The topic is never in the error: it is the key to the phone.
    if (!answer.ok)
      throw new Error(`attention.ntfy_failed:${String(answer.status)}`);
  }
}
