import "../org/org.css";
import "./requests.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { RequestsPanel } from "../../components/requests-view.ts";

export const metadata: Metadata = { title: "頼んだこと — OpenCEO" };
export default function RequestsPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(RequestsPanel));
}
