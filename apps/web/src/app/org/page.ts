import "./org.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { OrgTableView } from "../../components/org-table-view.ts";

/**
 * The organization table (CO-082, ADR 0108): who does what, for which
 * project, how often, as the owner writes it. What it shows comes from the
 * company's records through `/api/company/org-table`, which lets in the
 * owner only.
 */

export const metadata: Metadata = { title: "組織表 — OpenCEO" };

export default function OrgPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(OrgTableView));
}
