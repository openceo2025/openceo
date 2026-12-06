import "./office.css";
import { createElement } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Metadata, Viewport } from "next";

/**
 * The document shell.
 *
 * `viewport-fit` and a non-scaling-blocked viewport are the two things a
 * mobile-first client has to get right at this level: a page that disables
 * zoom is unusable for anyone who needs it, and the product is used on a phone.
 */

export const metadata: Metadata = {
  title: "OpenCEO",
  description: "Operate an AI game studio from your phone.",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout(props: {
  readonly children: ReactNode;
}): ReactElement {
  return createElement(
    "html",
    { lang: "en" },
    createElement("body", null, props.children),
  );
}
