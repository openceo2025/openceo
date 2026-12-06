import type { StorageLike } from "./company-room.ts";

/** Failed reads remain queued across reloads; only acknowledged IDs leave. */
export function sharedSeen(
  local: { has(id: string): boolean; add(id: string): void },
  storage: StorageLike | null,
  tell: (id: string) => Promise<unknown>,
): {
  has(id: string): boolean;
  add(id: string): void;
  flush(): Promise<void>;
  pending(): readonly string[];
} {
  const key = "openceo.seen.pending.v1";
  let pending = new Set<string>();
  try {
    const saved: unknown = JSON.parse(storage?.getItem(key) ?? "[]");
    if (Array.isArray(saved))
      pending = new Set(
        saved.filter((id): id is string => typeof id === "string"),
      );
  } catch {
    /* unavailable storage: retain pending IDs in this tab */
  }
  const save = (): void => {
    try {
      storage?.setItem(key, JSON.stringify([...pending]));
    } catch {
      /* tab still retains them */
    }
  };
  let running: Promise<void> | null = null;
  const flush = (): Promise<void> => {
    if (running) return running;
    running = (async () => {
      for (const id of [...pending]) {
        try {
          await tell(id);
          pending.delete(id);
          save();
        } catch {
          /* retry on next connected view */
        }
      }
    })().finally(() => {
      running = null;
    });
    return running;
  };
  return {
    has: (id) => local.has(id) || pending.has(id),
    add(id) {
      local.add(id);
      pending.add(id);
      save();
      void flush();
    },
    flush,
    pending: () => [...pending],
  };
}
