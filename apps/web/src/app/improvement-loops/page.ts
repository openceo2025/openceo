import "../org/org.css";
import "../dreaming/dreaming.css";
import "./improvement-loops.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { ImprovementLoopsPanel } from "../../components/improvement-loops-view.ts";

/**
 * The owner's improvement screen (ADR 0181): the tools, the content and the
 * aims, read side by side. Read-only; employees write the records with
 * their tools, and the owner decides every change.
 */

export const metadata: Metadata = { title: "改善ループ — OpenCEO" };

export default function ImprovementLoopsPage(): ReactElement {
  return createElement(
    ErrorBoundary,
    null,
    createElement(ImprovementLoopsPanel),
  );
}
