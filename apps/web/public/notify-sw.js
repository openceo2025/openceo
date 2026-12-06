/* global self */
// OpenCEO's notifications (ADR 0088): shown by the office page through this
// worker, which a phone's browser needs. Touching one brings the office back.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
// The office that is already open comes back, in the browser it is in, and
// is told which call was touched, so it opens that talk (CO-076). Only
// without one is a new window opened, at that call.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const call = typeof data.call === "string" ? data.call : "";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        const open = windows.find((one) => "focus" in one);
        if (open) {
          if (call) open.postMessage({ call });
          return open.focus();
        }
        return self.clients.openWindow(
          call ? `/#call=${encodeURIComponent(call)}` : "/",
        );
      }),
  );
});
