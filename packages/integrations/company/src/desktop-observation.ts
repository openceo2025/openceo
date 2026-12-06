/** Keep visible snapshot refs readable instead of serializing a duplicated native envelope. */
export function compactDesktopObservation(result: unknown): unknown {
  const envelope = result as { content?: { type?: string; text?: string }[] };
  for (const block of envelope.content ?? []) {
    if (block.type !== "text" || !block.text) continue;
    try {
      const native = JSON.parse(block.text) as {
        ok?: boolean;
        data?: Record<string, unknown>;
        error?: unknown;
      };
      if (native.ok !== true)
        return {
          content: [{ type: "text", text: JSON.stringify(native) }],
          isError: true,
        };
      const elements: Record<string, unknown>[] = [];
      let used = 0;
      let omitted = 0;
      const walk = (one: unknown, path: string[]): void => {
        if (!one || typeof one !== "object" || path.length > 16) return;
        if (Array.isArray(one)) {
          one.forEach((item) => walk(item, path));
          return;
        }
        const record = one as Record<string, unknown>;
        const name =
          typeof record["name"] === "string"
            ? record["name"].slice(0, 150)
            : "";
        const current = name ? [...path.slice(-3), name] : path;
        if (typeof record["ref_id"] === "string") {
          const item = {
            ref_id: record["ref_id"],
            role: record["role"],
            name,
            value:
              typeof record["value"] === "string"
                ? record["value"].slice(0, 1200)
                : undefined,
            actions: record["available_actions"],
            context: path.slice(-2),
          };
          const size = JSON.stringify(item).length;
          if (elements.length < 18 && used + size < 5000) {
            elements.push(item);
            used += size;
          } else omitted += 1;
        }
        if (Array.isArray(record["children"]))
          walk(record["children"], current);
      };
      walk(native.data?.["tree"], []);
      if (!elements.length) return result;
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              data: {
                snapshot_id: native.data?.["snapshot_id"],
                window_id: native.data?.["window_id"],
                complete: native.data?.["complete"] === true && omitted === 0,
                elements,
                omitted,
                instruction:
                  "Only these visible refs may be used; snapshot again after every action.",
              },
            }),
          },
        ],
        isError: false,
      };
    } catch {
      /* A non-JSON or synthetic envelope follows the existing bounded path. */
    }
  }
  return result;
}
