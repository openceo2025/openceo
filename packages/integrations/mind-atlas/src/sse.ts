/**
 * Server-sent events, read incrementally.
 *
 * Mind Atlas streams a run as SSE: an `event:` name, an optional `id:`, and one
 * `data:` line per frame, frames separated by a blank line. Chunks arrive cut
 * anywhere, so the reader holds a partial frame until its terminating blank
 * line arrives. A frame that never finishes is not a frame.
 */

export interface SseFrame {
  readonly event: string;
  readonly id: string | null;
  readonly data: string;
}

export class SseReader {
  #held = "";

  /** Feeds a chunk and returns every frame it completed. */
  push(chunk: string): SseFrame[] {
    this.#held += chunk.replace(/\r\n/g, "\n");
    const frames: SseFrame[] = [];
    let cut = this.#held.indexOf("\n\n");
    while (cut >= 0) {
      const block = this.#held.slice(0, cut);
      this.#held = this.#held.slice(cut + 2);
      const frame = parseBlock(block);
      if (frame !== null) frames.push(frame);
      cut = this.#held.indexOf("\n\n");
    }
    return frames;
  }
}

function parseBlock(block: string): SseFrame | null {
  let event = "message";
  let id: string | null = null;
  const data: string[] = [];
  for (const line of block.split("\n")) {
    // A line starting with a colon is a comment, which is how heartbeats are
    // usually sent. It proves the connection is alive and carries nothing.
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "id") id = value;
    else if (field === "data") data.push(value);
  }
  if (data.length === 0) return null;
  return { event, id, data: data.join("\n") };
}
