import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import type { OfficeState } from "../office/projection.ts";
import type { SceneDirective } from "../office/scene-model.ts";

/**
 * The application shell.
 *
 * Written with `createElement` rather than JSX on purpose. Node's type
 * stripping runs TypeScript directly but does not transform JSX, and the whole
 * repository runs its tests with one command and no compile step. Choosing a
 * second toolchain for this package, so that a handful of small components
 * could use angle brackets, would buy syntax at the cost of the property that
 * every other package's tests have.
 *
 * Nothing here decides anything. The shell renders state it is handed; the
 * office state comes from the projection and the projection comes from
 * persisted events (INV-001).
 */

const h = createElement;

export interface ShellProps {
  readonly office: OfficeState;
  readonly scene: SceneDirective;
  readonly connection: ConnectionState;
  /** Rendered inside the main region: the canvas, or its fallback. */
  readonly children?: ReactNode;
}

export type ConnectionState =
  "connecting" | "live" | "reconnecting" | "offline";

const CONNECTION_TEXT: Readonly<Record<ConnectionState, string>> = {
  connecting: "Connecting",
  live: "Live",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

/**
 * A mobile-first layout: one column, a header that stays, and a main region
 * that scrolls. There is no desktop-only affordance, because the smallest
 * screen is the one the product is used on.
 */
export function AppShell(props: ShellProps): ReactElement {
  return h(
    "div",
    { className: "shell" },
    h(
      "header",
      { className: "shell__header" },
      h("h1", { className: "shell__title" }, "OpenCEO"),
      h(
        "p",
        {
          className: "shell__connection",
          // A status role, not an alert: connection changes are informative and
          // must not interrupt whatever the reader is doing.
          role: "status",
          "aria-live": "polite",
        },
        CONNECTION_TEXT[props.connection],
      ),
    ),
    h(
      "main",
      { className: "shell__main" },
      props.children,
      ActivityRegion({ scene: props.scene, office: props.office }),
    ),
  );
}

/**
 * The textual mirror of the office.
 *
 * It is not a fallback that appears when something fails. It is always
 * rendered, because the office state has to be readable without a canvas, by a
 * screen reader, and in a screenshot pasted into a bug report. A visual-only
 * status is a status half the people using the product cannot read.
 */
export function ActivityRegion(props: {
  readonly scene: SceneDirective;
  readonly office: OfficeState;
}): ReactElement {
  return h(
    "section",
    {
      className: "activity",
      "aria-label": "Current activity",
      role: "status",
      "aria-live": "polite",
    },
    h("h2", { className: "activity__heading" }, "Activity"),
    h(
      "ul",
      { className: "activity__mirror" },
      ...props.scene.mirror.map((line, index) =>
        h("li", { key: `mirror-${String(index)}` }, line),
      ),
    ),
    props.office.timeline.length === 0
      ? EmptyState({
          message: "Nothing has happened yet on this run.",
        })
      : h(
          "ol",
          { className: "activity__timeline" },
          ...props.office.timeline.map((entry) =>
            h(
              "li",
              { key: `timeline-${String(entry.sequence)}` },
              `${String(entry.sequence)}. ${entry.label}`,
            ),
          ),
        ),
  );
}

/** Says what is absent and why, rather than showing an empty box. */
export function EmptyState(props: { readonly message: string }): ReactElement {
  return h("p", { className: "state state--empty" }, props.message);
}

/** Says that something is happening, for the case where nothing is yet visible. */
export function LoadingState(props: { readonly label: string }): ReactElement {
  return h(
    "p",
    {
      className: "state state--loading",
      role: "status",
      "aria-live": "polite",
    },
    props.label,
  );
}

/**
 * The error view.
 *
 * It renders a stable code and a message the Control Plane wrote. It never
 * renders an exception's message: that text is written by whatever failed, may
 * quote input, and is not addressed to a person using the product (INV-016).
 */
export function ErrorState(props: {
  readonly code: string;
  readonly message: string;
  readonly onRetry?: () => void;
}): ReactElement {
  return h(
    "div",
    { className: "state state--error", role: "alert" },
    h("p", { className: "state__message" }, props.message),
    h("p", { className: "state__code" }, props.code),
    props.onRetry === undefined
      ? null
      : h(
          "button",
          { type: "button", onClick: props.onRetry, className: "state__retry" },
          "Try again",
        ),
  );
}
