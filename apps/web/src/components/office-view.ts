"use client";

import { createElement, useEffect, useRef } from "react";
import type { ReactElement } from "react";
import { callPage } from "@openceo/integration-company";
import { mountConversationDesk } from "./conversation-desk.ts";
import { CompanyClient } from "@openceo/integration-company/client";
import {
  addressOfRoom,
  atlasLink,
  atlasUrl,
  officeSource,
  roomInAddress,
  seenStore,
  type StorageLike,
} from "../client/company-room.ts";
import { FakeEventStreamClient } from "../client/fakes.ts";
import {
  liveStream,
  liveStreamSettings,
  publicEnvironment,
} from "../client/live-stream.ts";
import { mindAtlasOverlay, mindAtlasSettings } from "../client/mind-atlas.ts";
import { sharedSeen } from "../client/seen-sync.ts";
import { mountOffice } from "../office/engine/office.ts";
import { createStream, opening } from "../office/engine/stream.ts";

/**
 * The office, on the page.
 *
 * All this does is hand the engine a container and take it away again. The
 * engine builds its own markup and owns the canvas, because a canvas that
 * React re-renders is a canvas that loses its contents; React owns the page
 * around it and nothing inside it.
 *
 * It runs in the browser only. There is nothing to render on the server: the
 * office is a canvas, and the accessible text that stands for it is produced
 * by the engine into a live region as soon as it mounts.
 */
export function OfficeView(): ReactElement {
  const holder = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = holder.current;
    if (!container) return;

    // Configured or not, the office sees the same port. Which implementation
    // it is handed is decided here and nowhere else (ADR 0039, ADR 0041,
    // ADR 0044, ADR 0049). The owner's room is the office unless another one
    // is chosen by name.
    const environment = publicEnvironment();
    if (officeSource(environment["NEXT_PUBLIC_OPENCEO_SOURCE"]) === "company") {
      return mountCompany(
        container,
        atlasUrl(environment["NEXT_PUBLIC_OPENCEO_ATLAS_URL"]),
      );
    }
    const atlas = mindAtlasSettings(environment);
    const overlay = atlas === null ? null : mindAtlasOverlay(atlas);
    const settings = overlay === null ? liveStreamSettings(environment) : null;
    const live =
      settings === null
        ? null
        : liveStream({
            settings,
            // Per tab. Two tabs sharing a consumer would resume each other's
            // cursor and each would see half the events.
            consumerId: `office-${Math.random().toString(36).slice(2, 10)}`,
          });

    const fake =
      overlay === null && live === null ? new FakeEventStreamClient() : null;
    const stream = overlay ?? live?.client ?? fake;
    const office = mountOffice({
      stream: stream ?? undefined,
      // The DOM types the engine declares are a narrow subset of the real ones,
      // which a browser satisfies. The cast is the seam between the two.
      document: document as unknown as Parameters<
        typeof mountOffice
      >[0]["document"],
      container: container as unknown as Parameters<
        typeof mountOffice
      >[0]["container"],
      window: window as unknown as Parameters<typeof mountOffice>[0]["window"],
    });

    if (overlay) {
      overlay.start();
    } else if (live) {
      live.client.start();
    } else if (fake) {
      // Nothing to connect to, so the office replays the written opening. It
      // goes through the same decode-and-deduplicate path the live client
      // uses, and the panel says 接続なし・台本を再生中 rather than letting a
      // fixture pass for a running company (INV-002).
      const written = createStream();
      for (const line of opening()) fake.deliver(written.envelope(line));
    }

    return () => {
      overlay?.stop();
      live?.client.stop();
      office.destroy();
    };
  }, []);

  return createElement("div", { className: "office-holder", ref: holder });
}

/** Storage the browser may refuse, read as "nothing stored" when it does. */
function storage(pick: () => Storage): StorageLike | null {
  try {
    return pick();
  } catch {
    return null;
  }
}

/**
 * The owner's room.
 *
 * Who works here and what they said comes from OpenCEO's own server, which is
 * what reaches the Mind Atlas bridge; the page never addresses the bridge.
 * The PC on the desk opens Mind Atlas's own screen as a page of its own,
 * because Mind Atlas keeps its notebooks in its own origin's storage and a
 * frame would see an empty copy.
 */
/**
 * Mind Atlas, in a tab of its own.
 *
 * Not this tab: on a phone Mind Atlas holds the back button so a stray swipe
 * does not close it, and an owner who came from the office would have no way
 * back. A named tab is reused when the PC is used again. Only if the browser
 * refuses a new tab does this one go instead.
 */
function openAtlas(target: string): void {
  // The office's own address, so Mind Atlas can offer the way back.
  const link = atlasLink(target, `${window.location.origin}/`);
  const opened = window.open(link, "openceo-mind-atlas");
  if (opened === null) window.location.assign(link);
}

/**
 * The number a phone arrived with from the PC's QR code (`#pair=123456`), and
 * then off the address bar, so it is neither bookmarked nor sent again.
 */
function pairingCodeFromLink(): string | undefined {
  const found = /^#pair=(\d{6})$/u.exec(window.location.hash);
  if (!found) return undefined;
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  return found[1];
}

function onThisMachine(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

function mountCompany(container: HTMLDivElement, target: string): () => void {
  const client = new CompanyClient();
  const reads = sharedSeen(
    seenStore(storage(() => window.localStorage)),
    storage(() => window.localStorage),
    (id) => client.markSeen(id),
  );
  // A tab that shows notifications itself says so: on the PC, OpenCEO then
  // leaves calling the owner to it (CO-076).
  client.notifies = () =>
    typeof Notification !== "undefined" &&
    Notification.permission === "granted";
  // Each tab on its own, and a closed one stops counting at once (CO-106).
  client.tab = tabId();
  const leave = (): void => client.leave();
  window.addEventListener("pagehide", leave);
  const office = mountOffice({
    document: document as unknown as Parameters<
      typeof mountOffice
    >[0]["document"],
    container: container as unknown as Parameters<
      typeof mountOffice
    >[0]["container"],
    window: window as unknown as Parameters<typeof mountOffice>[0]["window"],
    company: {
      conversationDesk: (root, target, update) =>
        mountConversationDesk(
          root as unknown as HTMLElement,
          target,
          (body) => client.nativeDesk(body),
          update,
        ),
      setConversations: async (on) => {
        await client.nativeDesk({ on });
      },
      watch: (onView, onError) =>
        client.watch(
          (view) => {
            void reads.flush();
            onView(view);
          },
          onError,
          {
            set: (run, ms) => window.setTimeout(run, ms),
            clear: (handle) => window.clearTimeout(handle as number),
          },
        ),
      hire: (request) => client.hire(request),
      talk: (employeeId, text, review, images) =>
        client.talk(employeeId, text, review, images),
      attachImage: (employeeId, file) =>
        client.attachImage(employeeId, file as Blob),
      memory: (employeeId) => client.memory(employeeId),
      setApiBudget: (vendor, usd) => client.setApiBudget(vendor, usd),
      setRole: (employeeId, change) => client.setRole(employeeId, change),
      rename: (employeeId, name) => client.rename(employeeId, name),
      setAccess: (employeeId, level) => client.setAccess(employeeId, level),
      answerDecision: (id, option) => client.answerDecision(id, option),
      setAutonomy: (employeeId, change) =>
        client.setAutonomy(employeeId, change),
      readDigest: (id) => client.readDigest(id),
      liftAccountHold: (account) => client.liftAccountHold(account),
      setRetrospectiveAuto: (auto) => client.setRetrospectiveAuto(auto),
      acceptAtlas: () => client.acceptAtlas(),
      moveFurniture: (key, x, y, room) => client.moveFurniture(key, x, y, room),
      modelChoices: (agency) => client.modelChoices(agency),
      modelCatalogue: () => client.modelCatalogue(),
      showPath: (path) => client.showPath(path),
      enableNotifications: () => enableNotifications(),
      notifyUnasked: () =>
        typeof Notification !== "undefined" &&
        Notification.permission === "default",
      // Says what became of it, so that a call this tab could not tell the
      // owner of goes out as a Windows notification (CO-113).
      notify: (note) => {
        void notifyOwner(note).then(({ outcome, reason }) => {
          if (outcome !== "off") client.tabNotice(note.tag, outcome, reason);
        });
      },
      testNotification: async (note) => {
        const { outcome, reason } = await notifyOwner(note, true);
        if (outcome === "failed") client.tabNotice(note.tag, outcome, reason);
        return outcome === "in-front" ? "shown" : outcome;
      },
      alert: (call) => alertHere(call.urgent),
      waiting: (count, urgent) => showWaiting(count, urgent),
      attention: {
        view: () => client.attention(),
        set: (change) => client.setAttention(change),
        test: () => client.testAttention(),
      },
      setProjectsRoot: (folder) => client.setProjectsRoot(folder),
      setAutoApprove: (on) => client.setAutoApprove(on),
      setRoomSize: (extra, room) => client.setRoomSize(extra, room),
      reserveRestart: (on) => client.reserveRestart(on),
      copyText: (text) => navigator.clipboard.writeText(text),
      cancelSchedule: (id) => client.cancelSchedule(id),
      setEffort: (employeeId, effort) => client.setEffort(employeeId, effort),
      setAssignment: (projectId, employeeId, assigned) =>
        client.setAssignment(projectId, employeeId, assigned),
      setProjectShared: (projectId, shared) =>
        client.setProjectShared(projectId, shared),
      setProjectOneAtATime: (projectId, on) =>
        client.setProjectOneAtATime(projectId, on),
      openPage: (path) => {
        window.open(path, "_blank", "noopener");
      },
      setLeave: (employeeId, onLeave) => client.setLeave(employeeId, onLeave),
      moveToRoom: (employeeId, room) => client.moveToRoom(employeeId, room),
      makeRoom: (name) => client.makeRoom(name),
      renameRoom: (id, name) => client.renameRoom(id, name),
      removeRoom: (id) => client.removeRoom(id),
      dismiss: (employeeId) => client.dismiss(employeeId),
      stop: (employeeId) => client.stop(employeeId),
      setModel: (employeeId, model) => client.setModel(employeeId, model),
      deleteImprovement: (target) => client.deleteImprovement(target),
      broadcast: (text) => client.broadcast(text),
      addProject: (text) => client.addProject(text),
      work: (employeeId, projectId, text) =>
        client.work(employeeId, projectId, text),
      decide: (requestId, fingerprint, decision) =>
        client.decide(requestId, fingerprint, decision),
      conversation: () => client.conversation(),
      ledgers: () => client.ledgers(),
      setSecretary: (employeeId, room) => client.setSecretary(employeeId, room),
      improvements: () => client.improvements(),
      decideImprovement: (id, decision) =>
        client.decideImprovement(id, decision),
      retrospect: () => client.retrospect(),
      wake: (employeeId) => client.wake(employeeId),
      wakeWithCode: (employeeId, loginId, code) =>
        client.wakeWithCode(employeeId, loginId, code),
      openLink: (url) => {
        window.open(url, "_blank", "noopener");
      },
      pairing: {
        code: pairingCodeFromLink(),
        start: () => client.startPairing(),
        pair: (code) => client.pair(code),
        devices: () => client.devices(),
        revoke: (deviceId) => client.revoke(deviceId),
      },
      // A phone's 127.0.0.1 is the phone itself, so Mind Atlas opens only on
      // the PC (ADR 0057).
      ...(onThisMachine(window.location.hostname)
        ? { openAtlas: () => openAtlas(target) }
        : {}),
      // The organization table, on the PC and on a phone alike (CO-084).
      openOrgTable: () => window.location.assign("/org"),
      openPermissions: () => window.location.assign("/permissions"),
      openRequests: () => window.location.assign("/requests"),
      seen: reads,
      // The room looked at is in the address, so a reload is still there
      // (ADR 0179).
      roomChoice: {
        get: () => roomInAddress(window.location.href),
        set: (room) =>
          window.history.replaceState(
            null,
            "",
            addressOfRoom(window.location.href, room),
          ),
      },
    },
  });
  // Opened from a notification, or one touched while open: its talk opens
  // (CO-076). A Windows notification and a push open `#call=<key>`; this
  // tab's own notifications say it to this tab.
  const fromLink = callFromLink();
  if (fromLink) office.openCall(fromLink);
  const onHash = () => {
    const key = callFromLink();
    if (key) office.openCall(key);
  };
  const onCall = (key: string) => office.openCall(key);
  callListeners.add(onCall);
  window.addEventListener("hashchange", onHash);
  const awake = keepAwake();
  return () => {
    awake();
    window.removeEventListener("pagehide", leave);
    leave();
    callListeners.delete(onCall);
    window.removeEventListener("hashchange", onHash);
    office.destroy();
  };
}

/** The call an address opens (`#call=<key>`), then off the address bar. */
function callFromLink(): string | null {
  const found = /^#call=([^&]+)$/u.exec(window.location.hash);
  if (!found?.[1]) return null;
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}`,
  );
  try {
    return decodeURIComponent(found[1]);
  } catch {
    return null;
  }
}

/** An id for this tab, new with every page (CO-106). */
function tabId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/** Who to tell when a notification of this tab's is touched (CO-076). */
const callListeners = new Set<(key: string) => void>();

function touched(key: string): void {
  for (const listener of callListeners) listener(key);
}

if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  // The worker says which notification was touched (notify-sw.js).
  navigator.serviceWorker.addEventListener("message", (event) => {
    const data = (event as MessageEvent).data as { call?: unknown } | null;
    if (data && typeof data.call === "string") touched(data.call);
  });
}

/**
 * Notifications when somebody calls (ADR 0088). A phone's browser shows them
 * only through a service worker; a PC's can show them directly. Nothing is
 * shown while the office is in front: the room already says it.
 */
async function enableNotifications(): Promise<
  "granted" | "denied" | "unsupported"
> {
  if (typeof Notification === "undefined") return "unsupported";
  const answer =
    Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
  if (answer !== "granted") return "denied";
  await notifyWorker();
  return "granted";
}

let worker: Promise<ServiceWorkerRegistration | null> | null = null;

function notifyWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!worker) {
    worker =
      "serviceWorker" in navigator
        ? navigator.serviceWorker
            .register("/notify-sw.js")
            .then(() => navigator.serviceWorker.ready)
            .catch(() => null)
        : Promise.resolve(null);
  }
  return worker;
}

/**
 * Calls the owner on this device while the office is shown (ADR 0102): a
 * vibration where the browser has one (Android; not iPhone), and for an
 * urgent call a short sound, which a browser plays only after the owner has
 * touched the page once.
 */
function alertHere(urgent: boolean): void {
  if (document.visibilityState !== "visible") return;
  try {
    navigator.vibrate?.(urgent ? [400, 150, 400, 150, 400] : [200]);
  } catch {
    // No vibration here.
  }
  if (!urgent) return;
  try {
    const AudioOf =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioOf) return;
    const audio = new AudioOf();
    for (const [at, pitch] of [
      [0, 880],
      [0.25, 660],
      [0.5, 880],
    ] as const) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = pitch;
      gain.gain.value = 0.15;
      tone.connect(gain).connect(audio.destination);
      tone.start(audio.currentTime + at);
      tone.stop(audio.currentTime + at + 0.18);
    }
    window.setTimeout(() => void audio.close().catch(() => undefined), 1500);
  } catch {
    // A browser that will not play before a touch.
  }
}

const BASE_TITLE = typeof document === "undefined" ? "" : document.title;

/**
 * How many calls wait, in the tab's title and on the app's icon (ADR 0102),
 * so a tab in the background still says so.
 */
function showWaiting(count: number, urgent: boolean): void {
  const base = BASE_TITLE || "OpenCEO";
  document.title =
    count === 0
      ? base
      : `${urgent ? "【返事待ち】" : ""}(${String(count)}) ${base}`;
  const badge = navigator as Navigator & {
    setAppBadge?: (count: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  void (
    count === 0 ? badge.clearAppBadge?.() : badge.setAppBadge?.(count)
  )?.catch(() => undefined);
}

/** What became of a notification, for the company to know (CO-113). */
interface NotifyResult {
  /**
   * `shown`: the browser took it. Whether Windows then shows it, no page can
   * tell. `off`: this tab may not notify, so it does not count as one that
   * does.
   */
  readonly outcome: "shown" | "in-front" | "failed" | "off";
  readonly reason: string;
}

function notifyFailed(error: unknown): NotifyResult {
  const { name, message } = (error ?? {}) as Partial<Error>;
  return {
    outcome: "failed",
    reason: `${name ?? "Error"}: ${message ?? String(error)}`,
  };
}

/**
 * Shows a notification, unless the owner is looking at the office. `trying`
 * is the owner's own test: shown even so, and touching it opens no talk.
 */
function notifyOwner(
  note: {
    title: string;
    body: string;
    tag: string;
    urgent?: boolean;
  },
  trying = false,
): Promise<NotifyResult> {
  if (
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  )
    return Promise.resolve({ outcome: "off", reason: "" });
  if (!trying && document.visibilityState === "visible" && document.hasFocus())
    return Promise.resolve({ outcome: "in-front", reason: "" });
  return notifyWorker().then((registration) => {
    // An urgent call stays until touched, and vibrates (ADR 0102). Touched,
    // it opens its talk (CO-076).
    const options = {
      body: note.body,
      tag: note.tag,
      data: trying ? {} : { call: note.tag, page: callPage(note.tag) },
      renotify: true,
      ...(note.urgent
        ? { requireInteraction: true, vibrate: [400, 150, 400, 150, 400] }
        : { vibrate: [200] }),
    } as unknown as NotificationOptions;
    if (registration) {
      return registration.showNotification(note.title, options).then(
        (): NotifyResult => ({ outcome: "shown", reason: "" }),
        (error: unknown) => notifyFailed(error),
      );
    }
    return new Promise<NotifyResult>((resolve) => {
      try {
        const shown = new Notification(note.title, options);
        shown.onshow = () => resolve({ outcome: "shown", reason: "" });
        shown.onerror = () =>
          resolve({ outcome: "failed", reason: "Notification: onerror" });
        shown.onclick = () => {
          window.focus();
          shown.close();
          if (trying) return;
          // A decision opens its own page, and the office stays (ADR 0175).
          const page = callPage(note.tag);
          if (!page || window.open(page, "_blank") === null) touched(note.tag);
        };
      } catch (error) {
        // A browser that shows them only through a worker, and has none.
        resolve(notifyFailed(error));
      }
    });
  });
}

/**
 * What the owner has read, for every device (ADR 0083): kept by the company
 * server, with this browser's own list in front of it so a reply reads as
 * read at once, before the server has answered.
 */
/**
 * On a phone, the screen stays on while the office is in front, so watching
 * the company does not mean tapping it awake (ADR 0074). The browser drops
 * the lock whenever the page is hidden, so it is taken again on return.
 * Nothing on a PC, and nothing where the browser has no wake lock.
 */
function keepAwake(): () => void {
  const wakeLock = (
    navigator as Navigator & {
      wakeLock?: {
        request(type: "screen"): Promise<{ release(): Promise<void> }>;
      };
    }
  ).wakeLock;
  if (!wakeLock || !window.matchMedia("(pointer: coarse)").matches) {
    return () => undefined;
  }
  let held: { release(): Promise<void> } | null = null;
  let stopped = false;
  const take = () => {
    if (stopped || document.visibilityState !== "visible") return;
    wakeLock
      .request("screen")
      .then((lock) => {
        held = lock;
      })
      .catch(() => undefined);
  };
  document.addEventListener("visibilitychange", take);
  take();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", take);
    void held?.release().catch(() => undefined);
  };
}
