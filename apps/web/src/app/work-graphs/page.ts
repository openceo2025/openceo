import "../org/org.css";
import "./work-graphs.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { WorkGraphsPanel } from "../../components/work-graphs-view.ts";
export const metadata: Metadata = { title: "仕事と学習 — OpenCEO" };
export default function WorkGraphsPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(WorkGraphsPanel));
}
