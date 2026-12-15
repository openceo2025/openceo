import { randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  relative,
  resolve,
} from "node:path";

/**
 * Pages an employee shows the owner (ADR 0095): a screen they started on
 * this PC (a preview), or one HTML page with a long report.
 *
 * Neither is written into a reply as an address. The office shows a button
 * under the reply of the turn that made it, and the button opens it wherever
 * the owner is: on the PC, or on the phone through the Wi-Fi.
 */

export type PageKind = "preview" | "report";

export interface Page {
  readonly id: string;
  readonly kind: PageKind;
  readonly employeeId: string;
  /** The turn whose reply shows the button. */
  readonly turnId: string;
  readonly title: string;
  readonly createdAt: string;
  /** A preview: the port on this machine, and the path to open. */
  readonly port?: number;
  readonly path?: string;
  /** A report: the HTML file; what is beside it may be shown with it. */
  readonly file?: string;
  /**
   * A report: the answers the owner pressed on it (ADR 0171). The same
   * answer is sent once, however often the page is opened.
   */
  readonly answers?: readonly { readonly text: string; readonly at: string }[];
}

/** What the office is told of a page. */
export interface PageView {
  readonly id: string;
  readonly kind: PageKind;
  readonly employeeId: string;
  readonly turnId: string;
  readonly title: string;
  readonly createdAt: string;
}

/** The pages kept, newest last. */
export const PAGES_KEPT = 100;

export function pageView(page: Page): PageView {
  const { id, kind, employeeId, turnId, title, createdAt } = page;
  return { id, kind, employeeId, turnId, title, createdAt };
}

export function isPage(value: unknown): value is Page {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    (one["kind"] === "preview" || one["kind"] === "report") &&
    typeof one["employeeId"] === "string" &&
    typeof one["turnId"] === "string" &&
    typeof one["title"] === "string" &&
    typeof one["createdAt"] === "string"
  );
}

/** A short title, or the fallback. */
export function titleOf(value: unknown, fallback: string): string {
  const text =
    typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
  return (text || fallback).slice(0, 60);
}

/** A path on the screen to open: one starting at its root. */
export function previewPath(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return "/";
  if (typeof value !== "string") return null;
  const path = value.trim();
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (/[\s\\]/u.test(path)) return null;
  return path.slice(0, 500);
}

/** A port a screen of an employee's may be on. */
export function previewPort(
  value: unknown,
  reserved: readonly number[],
): number | null {
  const port = typeof value === "string" ? Number(value) : value;
  if (typeof port !== "number" || !Number.isInteger(port)) return null;
  if (port < 1024 || port > 65535) return null;
  if (reserved.includes(port)) return null;
  return port;
}

// ------------------------------------------------------------------ reports

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".woff2": "font/woff2",
};
const MAX_BYTES = 20 * 1024 * 1024;

/** Whether `child` is `parent` or inside it. */
export function inside(parent: string, child: string): boolean {
  const way = relative(resolve(parent), resolve(child));
  return way === "" || (!way.startsWith("..") && !isAbsolute(way));
}

/**
 * The report's file, checked: an existing .html file inside one of the
 * folders given (the employee's room, the owner's projects). Null when not.
 */
export async function reportFile(
  value: unknown,
  folders: readonly string[],
): Promise<string | null> {
  if (typeof value !== "string" || !isAbsolute(value.trim())) return null;
  const file = resolve(value.trim());
  if (![".html", ".htm"].includes(extname(file).toLowerCase())) return null;
  const folder = folders.find((one) => inside(one, file));
  if (folder === undefined) return null;
  // Nothing hidden below the folder (the room itself is under ~/.openceo).
  if (
    relative(resolve(folder), file)
      .split(/[\\/]/u)
      .some((part) => part.startsWith("."))
  ) {
    return null;
  }
  try {
    return (await stat(file)).isFile() ? file : null;
  } catch {
    return null;
  }
}

const PICTURES = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif"];

/**
 * A picture an employee shows with a decision (ADR 0171), checked: an
 * existing image inside one of the folders given, not hidden below it.
 * Null when not.
 */
export async function pictureFile(
  value: unknown,
  folders: readonly string[],
): Promise<string | null> {
  if (typeof value !== "string" || !isAbsolute(value.trim())) return null;
  const file = resolve(value.trim());
  if (!PICTURES.includes(extname(file).toLowerCase())) return null;
  const folder = folders.find((one) => inside(one, file));
  if (folder === undefined) return null;
  if (
    relative(resolve(folder), file)
      .split(/[\\/]/u)
      .some((part) => part.startsWith("."))
  ) {
    return null;
  }
  try {
    const found = await stat(file);
    return found.isFile() && found.size <= MAX_BYTES ? file : null;
  } catch {
    return null;
  }
}

/** One picture of a decision's page, as it is on this PC now. */
export async function servePicture(file: string): Promise<Served> {
  const type = TYPES[extname(file).toLowerCase()];
  try {
    const found = await stat(file);
    if (!type || !found.isFile() || found.size > MAX_BYTES) throw new Error();
    return {
      status: 200,
      type,
      body: new Uint8Array(await readFile(file)),
      headers: SAFE,
    };
  } catch {
    return {
      status: 404,
      type: "text/plain; charset=utf-8",
      body: "その絵は、もうこの PC にありません。",
    };
  }
}

/** What a page OpenCEO writes itself may load and run (ADR 0171). */
export function ownPageHeaders(nonce: string): Record<string, string> {
  return {
    ...SAFE,
    "content-security-policy": [
      "default-src 'self'",
      "img-src 'self' data:",
      "style-src 'unsafe-inline'",
      `script-src 'nonce-${nonce}'`,
      "connect-src 'self'",
      "form-action 'none'",
      "frame-src 'none'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join("; "),
  };
}

export interface Served {
  readonly status: number;
  readonly type: string;
  readonly body: Uint8Array | string;
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * One file of a report: the page itself, or something beside it (an image,
 * a style). Nothing above the page's folder, nothing hidden, nothing that is
 * not a picture, style, font or text. The page runs no script of its own:
 * only the one OpenCEO adds, for its buttons.
 */
export async function serveReport(
  page: Page,
  rest: string,
  answerPath: string,
): Promise<Served> {
  const notFound: Served = {
    status: 404,
    type: "text/plain; charset=utf-8",
    body: "そのファイルは、この報告ページにありません。",
  };
  if (!page.file) return notFound;
  const folder = dirname(page.file);
  const wanted = rest === "" ? basename(page.file) : decodeSafely(rest);
  if (wanted === null) return notFound;
  const file = resolve(folder, wanted);
  if (!inside(folder, file) || file === folder) return notFound;
  if (
    relative(folder, file)
      .split(/[\\/]/u)
      .some((part) => part.startsWith("."))
  ) {
    return notFound;
  }
  const type = TYPES[extname(file).toLowerCase()];
  if (!type) return notFound;
  let bytes: Buffer;
  try {
    const found = await stat(file);
    if (!found.isFile() || found.size > MAX_BYTES) return notFound;
    bytes = await readFile(file);
  } catch {
    return notFound;
  }
  if (!type.startsWith("text/html")) {
    return { status: 200, type, body: new Uint8Array(bytes), headers: SAFE };
  }
  const nonce = randomBytes(16).toString("base64");
  // Where its own relative links start: the page's folder under
  // /report/<id>/, whether or not the address kept its last slash.
  const base = `/report/${encodeURIComponent(page.id)}/${relative(
    folder,
    dirname(file),
  )
    .split(/[\\/]/u)
    .filter(Boolean)
    .map((part) => `${encodeURIComponent(part)}/`)
    .join("")}`;
  return {
    status: 200,
    type,
    body: withButtons(bytes.toString("utf8"), nonce, answerPath, page.title, {
      base,
      sent: (page.answers ?? []).map((one) => one.text),
    }),
    headers: {
      ...SAFE,
      // Only OpenCEO's own script runs; the page's own does not. Pictures,
      // styles and fonts come from beside the page.
      "content-security-policy": [
        "default-src 'self'",
        "img-src 'self' data:",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self' data:",
        `script-src 'nonce-${nonce}'`,
        "connect-src 'self'",
        "form-action 'none'",
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
      ].join("; "),
    },
  };
}

const SAFE: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

function decodeSafely(rest: string): string | null {
  try {
    const decoded = rest
      .split("/")
      .map((part) => decodeURIComponent(part))
      .join("/");
    return decoded.includes("\0") ? null : decoded;
  } catch {
    return null;
  }
}

/**
 * The page with a way back to the office at the top, and its answer buttons
 * working: anything marked `data-openceo-answer="..."` sends those words to
 * the employee who made the page, as the owner's reply.
 */
export function withButtons(
  html: string,
  nonce: string,
  answerPath: string,
  title: string,
  options: {
    readonly base?: string;
    /** Answers pressed before: their buttons say so, and send nothing. */
    readonly sent?: readonly string[];
  } = {},
): string {
  const script = `<script nonce="${nonce}">(() => {
  const path = ${JSON.stringify(answerPath)};
  const sent = ${JSON.stringify(options.sent ?? []).replace(/</gu, "\\u003c")};
  const bar = document.createElement("div");
  bar.setAttribute("style", "position:sticky;top:0;z-index:2147483647;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#1b1b24;color:#fff;font:14px/1.4 system-ui,sans-serif");
  const back = document.createElement("a");
  back.href = "/";
  back.textContent = "← OpenCEO に戻る";
  back.setAttribute("style", "color:#ffd27a;text-decoration:none");
  const name = document.createElement("span");
  name.textContent = ${JSON.stringify(title)};
  name.setAttribute("style", "opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
  bar.append(back, name);
  document.body.prepend(bar);
  for (const button of document.querySelectorAll("[data-openceo-answer]")) {
    const said = (button.getAttribute("data-openceo-answer") || button.textContent || "").trim();
    if (sent.includes(said)) {
      button.dataset.sent = "1";
      button.textContent = (button.textContent || "") + "（送りました）";
    }
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      const text = button.getAttribute("data-openceo-answer") || button.textContent || "";
      if (!text.trim() || button.dataset.sent) return;
      button.dataset.sent = "1";
      const before = button.textContent;
      try {
        const answer = await fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: text.trim() }),
        });
        if (!answer.ok) throw new Error(String(answer.status));
        button.textContent = before + "（送りました）";
      } catch {
        delete button.dataset.sent;
        button.textContent = before + "（送れませんでした）";
      }
    });
  }
})();</script>`;
  const at = html.search(/<\/body\s*>/iu);
  const done =
    at < 0
      ? `${html}\n${script}\n`
      : `${html.slice(0, at)}${script}\n${html.slice(at)}`;
  if (!options.base) return done;
  // The page's own <base> gives way: its relative links stay in its folder.
  const base = `<base href="${options.base.replace(/"/gu, "%22")}">`;
  const plain = done.replace(/<base\b[^>]*>/giu, "");
  const head = /<head\b[^>]*>/iu.exec(plain);
  if (!head) return `${base}${plain}`;
  const end = head.index + head[0].length;
  return `${plain.slice(0, end)}${base}${plain.slice(end)}`;
}
