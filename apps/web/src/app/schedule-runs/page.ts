import "../org/org.css";
import "./schedule-runs.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { ScheduleRunsPanel } from "../../components/schedule-runs-view.ts";
export const metadata: Metadata = { title: "定期実行の記録 — OpenCEO" };
export default function ScheduleRunsPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(ScheduleRunsPanel));
}
