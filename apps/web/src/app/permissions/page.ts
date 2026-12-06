import "../org/org.css";
import "./permissions.css";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { Metadata } from "next";
import { ErrorBoundary } from "../../components/error-boundary.ts";
import { PermissionsPanel } from "../../components/permissions-view.ts";

/**
 * The permission panel (ADR 0109): each employee's permissions as fixed
 * parameters, and every schedule. What it shows comes from
 * `/api/company/permissions`, which lets in the owner only.
 */

export const metadata: Metadata = { title: "権限と予定 — OpenCEO" };

export default function PermissionsPage(): ReactElement {
  return createElement(ErrorBoundary, null, createElement(PermissionsPanel));
}
