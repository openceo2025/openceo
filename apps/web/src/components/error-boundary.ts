"use client";

import { Component, createElement } from "react";
import type { ErrorInfo, ReactElement, ReactNode } from "react";
import { ErrorState } from "./shell.ts";

/**
 * The last line before a rendering failure blanks the screen.
 *
 * It runs on the client and says so. An error boundary is a class component
 * with state, which a server component cannot be, and it would have nothing to
 * catch on the server anyway: server rendering propagates a failure rather than
 * handing it to a boundary.
 *
 * A component that throws takes its whole subtree with it. Without a boundary
 * the operator sees an empty page and has nothing to report; with one they see
 * a stable code and can still reach the rest of the shell.
 *
 * The thrown value is deliberately not shown. It is written by whatever failed,
 * it frequently quotes the data being rendered, and it is not addressed to a
 * person (INV-016). What is shown is a fixed message and a code.
 */

export interface ErrorBoundaryProps {
  readonly children: ReactNode;
  /** Receives the failure for diagnostics. Never used to render. */
  readonly onError?: (error: unknown, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return renderFailure();
    }
    return this.props.children;
  }
}

function renderFailure(): ReactElement {
  return createElement(ErrorState, {
    code: "VIEW_RENDER_FAILED",
    message: "This view could not be displayed.",
  });
}
