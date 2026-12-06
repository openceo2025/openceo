/**
 * Builds the office as one self-contained HTML file.
 *
 * The published artifact has no server, so three things that the served app
 * gets from Next.js have to be folded into the file: the stylesheet, the
 * sprite sheets, and the module graph. Nothing is rewritten on the way in —
 * the CSS is `apps/web/src/app/office.css` unchanged and the engine is the
 * same one `apps/web` mounts, so what the artifact shows is what the app
 * shows, minus the parts that need a Control Plane to be true.
 *
 * The office runs offline here: no endpoint is configured, so it replays the
 * written opening through the same decode-and-reduce path the live client
 * uses, and its panel says 接続なし・台本を再生中 rather than letting a
 * fixture pass for a running company (INV-002).
 *
 * With `--preview` it builds the owner's room instead, for checking on a phone
 * (CO-005, docs/development/phone-preview.md). The company then runs inside
 * the page: the same `CompanyService` the room's server runs, over records in
 * memory, answered by the recorded bridge (ADR 0050). Nothing is sent
 * anywhere and the room says 録画を再生中 throughout.
 *
 * Usage: node scripts/build-office-artifact.mjs [--preview] [outfile]
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Resolved rather than assembled from a path. esbuild is a direct devDependency
// pinned in the manifest; reaching into the store for a transitive copy would
// bind this script to whichever version something else happened to install.
// Its JavaScript API, not `bin/esbuild`: once esbuild's install script has run,
// that file is the platform's native binary, which `node` cannot execute.
const esbuild = createRequire(import.meta.url)("esbuild");
const args = process.argv.slice(2);
const preview = args.includes("--preview");
const outFile = path.resolve(
  args.find((one) => one !== "--preview") ??
    path.join(
      root,
      "dist",
      preview ? "openceo-office-preview.html" : "openceo-office.html",
    ),
);

const SHEETS = ["tiles.png", "characters.png", "catalogue.png"];

/**
 * The entry point, written to a temporary directory rather than into the
 * repository. It exists only for the duration of the bundle: a file that lives
 * in `src` would be a second composition root that nothing tests.
 */
const source = (file) => JSON.stringify(path.join(root, file));
const officeEntry = `
import { FakeEventStreamClient } from ${JSON.stringify(path.join(root, "apps/web/src/client/fakes.ts"))};
import { mountOffice } from ${JSON.stringify(path.join(root, "apps/web/src/office/engine/office.ts"))};
import { createStream, opening } from ${JSON.stringify(path.join(root, "apps/web/src/office/engine/stream.ts"))};

const container = document.getElementById("office-root");
if (container) {
  const stream = new FakeEventStreamClient();
  const office = mountOffice({
    stream,
    assets: (file) => OFFICE_SHEETS[file] ?? "",
    document,
    container,
    window,
  });
  const written = createStream();
  for (const line of opening()) stream.deliver(written.envelope(line));
  globalThis.office = office;
}
`;

/**
 * The owner's room, with the company in the page. The PC has no Mind Atlas
 * behind it here, so it is not given one and says so when used.
 */
const previewEntry = `
import { previewCompany } from ${source("packages/integrations/company/src/preview.ts")};
import { mountOffice } from ${source("apps/web/src/office/engine/office.ts")};

const container = document.getElementById("office-root");
if (container) {
  const company = previewCompany();
  const seen = new Set();
  const office = mountOffice({
    assets: (file) => OFFICE_SHEETS[file] ?? "",
    document,
    container,
    window,
    company: {
      watch: (onView, onError) => company.watch(onView, onError),
      hire: (request) => company.hire(request),
      talk: (employeeId, text) => company.talk(employeeId, text),
      memory: (employeeId) => company.memory(employeeId),
      seen: { has: (id) => seen.has(id), add: (id) => void seen.add(id) },
    },
  });
  globalThis.office = office;
}
`;
const entry = preview ? previewEntry : officeEntry;

const work = fs.mkdtempSync(path.join(os.tmpdir(), "openceo-artifact-"));
try {
  const entryFile = path.join(work, "entry.ts");
  const bundleFile = path.join(work, "office.js");
  fs.writeFileSync(entryFile, entry);

  esbuild.buildSync({
    absWorkingDir: root,
    entryPoints: [entryFile],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    minify: true,
    outfile: bundleFile,
    logLevel: "error",
  });

  const sheets = Object.fromEntries(
    SHEETS.map((name) => [
      name,
      `data:image/png;base64,${fs
        .readFileSync(path.join(root, "apps/web/public/office", name))
        .toString("base64")}`,
    ]),
  );

  const css = fs.readFileSync(
    path.join(root, "apps/web/src/app/office.css"),
    "utf8",
  );
  const shell = fs.readFileSync(
    path.join(root, "scripts/office-artifact-shell.html"),
    "utf8",
  );

  const html = (
    preview
      ? shell
          .replace(
            "<title>OpenCEO Office</title>",
            "<title>OpenCEO 社長室</title>",
          )
          .replace(
            '<span class="tag">開発中</span>',
            '<span class="tag">プレビュー・録画で動作</span>',
          )
      : shell
  )
    .replace("/*STYLES*/", css)
    .replace("/*SHEETS*/", `var OFFICE_SHEETS=${JSON.stringify(sheets)};`)
    .replace("/*BUNDLE*/", () => fs.readFileSync(bundleFile, "utf8"));

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, html);
  const size = fs.statSync(outFile).size;
  console.log(`${outFile} (${String(Math.round(size / 1024))} KB)`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
