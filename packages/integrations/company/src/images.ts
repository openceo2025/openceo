/**
 * Images the owner attaches to what they say to an employee (CO-067).
 *
 * The bridge passes no image to an employee's tool, only words. So each image
 * is kept in the company's data, in the employee's room, and the words they
 * receive name its path; Claude Code's Read tool and Codex can open it there.
 * Images never go into Git, logs or telemetry: only their names and paths do.
 *
 * Pure, apart from reading a request's body.
 */

import { ServiceRefusal } from "./refusal.ts";

/** The most one image may be: a phone's photo fits, a video does not. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** How many images one message may carry. */
export const MAX_IMAGES = 4;

export type ImageKind = "png" | "jpg" | "gif" | "webp";

/** The types the upload accepts, by the name a browser gives them. */
const TYPES: Readonly<Record<string, ImageKind>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * The Content-Type an upload must carry. None of them is one a page on
 * another site may send without asking first (CORS), as for JSON.
 */
export const IMAGE_CONTENT_TYPE = /^image\/(?:png|jpeg|gif|webp)\s*(?:;.*)?$/iu;

/** A kept image's name: made by OpenCEO, never by the sender. */
const NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|gif|webp)$/u;

export function isImageName(value: unknown): value is string {
  return typeof value === "string" && NAME.test(value);
}

/**
 * What the bytes are, from their first bytes rather than what the sender
 * said. SVG and anything else is not an image here.
 */
export function imageKindOf(bytes: Uint8Array): ImageKind | null {
  const starts = (...head: number[]): boolean =>
    head.every((value, index) => bytes[index] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "gif";
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "webp";
  return null;
}

/**
 * The image's kind, or why it is refused: too large, empty, or not the image
 * it says it is.
 */
export function checkImage(type: string, bytes: Uint8Array): ImageKind {
  if (bytes.length === 0) throw new ServiceRefusal("画像が空です。");
  if (bytes.length > MAX_IMAGE_BYTES) throw tooLarge();
  const declared = TYPES[type.split(";")[0]?.trim().toLowerCase() ?? ""];
  const kind = imageKindOf(bytes);
  if (!declared || !kind || kind !== declared) {
    throw new ServiceRefusal(
      "画像（PNG・JPEG・GIF・WebP）だけを添付できます。",
      415,
    );
  }
  return kind;
}

function tooLarge(): ServiceRefusal {
  return new ServiceRefusal(
    `画像が大きすぎます。1枚 ${String(MAX_IMAGE_BYTES / 1024 / 1024)}MB までです。`,
    413,
  );
}

/**
 * Reads an upload's body, refusing it as soon as it is larger than an image
 * may be, so a large one is never held whole.
 */
export async function imageBodyOf(request: Request): Promise<Uint8Array> {
  const said = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(said) && said > MAX_IMAGE_BYTES) throw tooLarge();
  if (!request.body) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * The images named in a message, checked: at most MAX_IMAGES, each a name
 * OpenCEO gave, none twice. An absent field is no images.
 */
export function imageNamesOf(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_IMAGES) {
    throw new ServiceRefusal(
      `画像は一度に ${String(MAX_IMAGES)} 枚まで添付できます。`,
    );
  }
  const names: string[] = [];
  for (const one of raw) {
    if (!isImageName(one))
      throw new ServiceRefusal("添付した画像が見つかりません。");
    if (!names.includes(one)) names.push(one);
  }
  return names;
}

/**
 * What the employee is told about the images, after what the owner said.
 * The same words are kept in the history, so it shows they were attached.
 */
export function withImages(text: string, paths: readonly string[]): string {
  if (paths.length === 0) return text;
  const lines = paths.map((path) => `（画像を添付しました: ${path}）`);
  return [text || "（画像だけを送りました）", "", ...lines].join("\n");
}
