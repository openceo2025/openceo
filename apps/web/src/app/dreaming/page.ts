import "../org/org.css";
import "./dreaming.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { DreamingPanel } from "../../components/dreaming-view.ts";

/**
 * The owner's dreaming screen (ADR 0131): what each posting employee
 * remembers, per account. Read-only; the employee consolidates its own
 * records with its tools.
 */

export const metadata: Metadata = { title: "発信の記憶 — OpenCEO" };

export default function DreamingPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(DreamingPanel));
}
