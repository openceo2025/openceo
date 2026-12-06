import { createElement } from "react";
import type { ReactElement } from "react";
import { ErrorBoundary } from "../components/error-boundary.ts";
import { OfficeView } from "../components/office-view.ts";

/**
 * The office.
 *
 * What it shows is the opening situation written in `src/office/data/world.ts`,
 * reduced through the same event path the live stream will use. It is a
 * fixture, not a claim that any work happened: subscribing to the durable
 * stream is `OFF-003`, and until that lands nothing here is following a run.
 */
export default function OfficePage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(OfficeView));
}
