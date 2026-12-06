import { MemoryRecords } from "./records.ts";
import { RecordedBridge, type Recording } from "./recorded.ts";
import { BUILT_IN_RECORDINGS } from "./recordings.ts";
import { CompanyService } from "./service.ts";
import type {
  CompanyView,
  EmployeeView,
  HireRequest,
  MemoryView,
  TurnView,
} from "./types.ts";

/**
 * The company, running inside the page, for checking the room on a phone
 * (CO-005).
 *
 * The preview is one HTML file with no server behind it, so the company that
 * answers it lives in the page: the same `CompanyService` the room's server
 * runs, over records kept in memory, answered by the recorded bridge (ADR
 * 0050). Hiring, talking and the walk to each tool's place therefore go
 * through the code the room really runs. Nothing is sent anywhere, nothing
 * survives a reload, and the room says 録画を再生中 throughout.
 *
 * What it hands back has the shape the office engine's `CompanyLink` asks
 * for, minus the PC: there is no Mind Atlas behind a preview.
 */

export interface PreviewCompany {
  watch(
    onView: (view: CompanyView) => void,
    onError: (message: string) => void,
  ): () => void;
  hire(request: HireRequest): Promise<EmployeeView>;
  talk(employeeId: string, text: string): Promise<TurnView>;
  memory(employeeId: string): Promise<MemoryView>;
  /** For tests: settles once every conversation has been played. */
  idle(): Promise<void>;
}

export interface PreviewOptions {
  readonly recordings?: readonly Recording[];
  /** 1 is the recorded pace; 0 plays at once. */
  readonly pace?: number;
  readonly timer?: {
    set: (run: () => void, ms: number) => unknown;
    clear: (handle: unknown) => void;
  };
  readonly sleep?: (ms: number) => Promise<void>;
}

export function previewCompany(options: PreviewOptions = {}): PreviewCompany {
  const service = new CompanyService({
    store: new MemoryRecords(),
    bridge: new RecordedBridge({
      recordings: options.recordings ?? BUILT_IN_RECORDINGS,
      pace: options.pace ?? 1,
      ...(options.sleep ? { sleep: options.sleep } : {}),
    }),
    constitution: null,
  });
  const timer = options.timer ?? {
    set: (run: () => void, ms: number) => setTimeout(run, ms),
    clear: (handle: unknown) =>
      clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const watchers = new Set<() => void>();
  const message = (error: unknown): string =>
    String((error as Error)?.message ?? error);

  return {
    watch(onView, onError) {
      let stopped = false;
      let handle: unknown = null;
      // One read at a time, in order: a refresh asked for mid-read is queued
      // behind it rather than racing it.
      let queue: Promise<void> = Promise.resolve();
      const read = async (): Promise<void> => {
        let busy = false;
        try {
          const view = await service.view();
          if (stopped) return;
          busy = view.employees.some(
            (one) => one.state === "thinking" || one.state === "responding",
          );
          onView(view);
        } catch (error) {
          if (stopped) return;
          onError(message(error));
        }
        if (stopped) return;
        if (handle !== null) timer.clear(handle);
        // Faster than the served room: there is no network to spare here,
        // and a step shown late is a step the owner does not see.
        handle = timer.set(tick, busy ? 300 : 2000);
      };
      function tick(): void {
        queue = queue.then(read);
      }
      // A change made here is shown at once rather than at the next tick.
      const now = (): void => {
        if (stopped) return;
        if (handle !== null) timer.clear(handle);
        handle = null;
        tick();
      };
      watchers.add(now);
      tick();
      return () => {
        stopped = true;
        watchers.delete(now);
        if (handle !== null) timer.clear(handle);
      };
    },
    async hire(request) {
      const hired = await service.hire(request);
      for (const refresh of watchers) refresh();
      return hired;
    },
    async talk(employeeId, text) {
      const { turn, done } = await service.talk(employeeId, { text });
      void done.then(() => {
        for (const refresh of watchers) refresh();
      });
      for (const refresh of watchers) refresh();
      return turn;
    },
    memory: (employeeId) => service.memory(employeeId),
    idle: () => service.idle(),
  };
}
