import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CHILD_NEXT_DIST, CHILD_PORTS, childConfig } from "./child-config.mjs";

/**
 * Makes the child's room once (ADR 0091): its own records, one employee on
 * DeepSeek's API with deepseek-flash, one Roblox folder, and nothing of the
 * company's. Running it again only repairs what is missing; the employee is
 * never duplicated and its model is kept as set.
 *
 *   corepack pnpm run child:setup
 *
 *   OPENCEO_CHILD_DATA_DIR    the room's records (default ~/.openceo-child)
 *   OPENCEO_CHILD_WORKSPACE   the Roblox folder (default ~/OpenCEO-Child/Roblox)
 *
 * It builds the company package when it is not built yet. It starts nothing
 * and does not touch the company's own records.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { dataDir, workspace } = childConfig();
const companyDir = path.join(dataDir, "companies", "default");
const storeScript = path.join(
  root,
  "packages",
  "integrations",
  "company",
  "dist",
  "store.js",
);

/** The fixed employee: one person, one agency, one model. */
const EMPLOYEE = {
  name: "ロビー",
  look: "look-a",
  agency: "deepseek-api",
  tool: "claude-code",
  model: "deepseek-flash",
  effort: "medium",
};

if (!existsSync(storeScript)) {
  process.stdout.write("[child] 会社のプログラムを build します…\n");
  const args = ["--filter", "@openceo/integration-company...", "run", "build"];
  const pnpm = process.env.npm_execpath;
  const result = pnpm
    ? spawnSync(process.execPath, [pnpm, ...args], {
        cwd: root,
        stdio: "inherit",
      })
    : spawnSync("corepack", ["pnpm", ...args], {
        cwd: root,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
  if (result.status !== 0 || !existsSync(storeScript)) {
    process.stderr.write(
      "[child] build に失敗しました。corepack pnpm run build を確かめてください。\n",
    );
    process.exit(result.status ?? 1);
  }
}

await mkdir(workspace, { recursive: true });
await mkdir(companyDir, { recursive: true });

// The room's name, kept if the child already gave it one.
const companyFile = path.join(companyDir, "company.json");
let company;
try {
  company = JSON.parse(await readFile(companyFile, "utf8"));
} catch {
  company = null;
}
if (!company || typeof company.name !== "string") {
  company = {
    id: "default",
    name: "ロボックス工作室",
    createdAt: new Date().toISOString(),
  };
  await writeFile(companyFile, `${JSON.stringify(company, null, 2)}\n`, "utf8");
} else if (company.name === "OpenCEO 株式会社") {
  company = { ...company, name: "ロボックス工作室" };
  await writeFile(companyFile, `${JSON.stringify(company, null, 2)}\n`, "utf8");
}

// The room's own rules, copied into the employee's room as CONSTITUTION.md
// by the server (OPENCEO_CONSTITUTION_PATH points here).
await writeFile(
  path.join(dataDir, "RULES.md"),
  `# この部屋のきまり

- ここは、Roblox のゲームを作るための部屋です。社員は1人だけです。
- モデルは deepseek-flash、派遣元は DeepSeek（API）に固定です。子どもは変えられません。
- 書き込みは、Roblox のフォルダ（${workspace}）の中だけです。
- ほかの会社の記録、Mind Atlas のデータ、社長の個人ファイルは読みません。
- 外部への公開・送信・購入・課金はしません。Roblox への公開もしません。
- 子どもの個人情報（本名、住所、学校、電話番号、写真など）は聞き出さず、書き残しません。
`,
  "utf8",
);

const { CompanyStore } = await import(pathToFileURL(storeScript).href);
const store = new CompanyStore(dataDir);

// One employee, and never a second one.
let employees = await store.employees();
let profile = employees[0] ?? null;
let hired = false;
if (!profile) {
  profile = await store.hire(EMPLOYEE);
  hired = true;
  employees = [profile];
}
if (employees.length > 1) {
  process.stderr.write(
    `[child] 社員が ${String(employees.length)} 人います。この部屋は1人だけです。余分な社員は消していません。確かめてください。\n`,
  );
}
if (profile.agency !== EMPLOYEE.agency || profile.tool !== EMPLOYEE.tool) {
  process.stderr.write(
    `[child] 「${profile.name}」の派遣元か道具が決めたものと違います（${profile.agency} / ${profile.tool}）。変えていません。setup では直せないので、記録を確かめてください。\n`,
  );
  process.exit(1);
}
if (profile.model !== EMPLOYEE.model) {
  profile =
    (await store.updateProfile(profile.id, { model: EMPLOYEE.model })) ??
    profile;
}
await store.setAccess(profile.id, "trusted");
await store.setRole(profile.id, {
  title: "Robloxゲーム作り担当",
  mission: "Roblox のゲーム作りだけを、やさしい日本語で手伝う。",
  reportsTo: "社長",
});

// One Roblox folder, added once.
let project = (await store.projects())[0] ?? null;
if (!project) {
  project = await store.addProject({
    name: "Roblox",
    folder: workspace,
    atlasCard: "Roblox",
  });
} else if (path.resolve(project.folder) !== path.resolve(workspace)) {
  process.stderr.write(
    `[child] プロジェクトのフォルダが決めたものと違います（${project.folder}）。変えていません。\n`,
  );
}
const assignments = await store.assignments();
if (
  !assignments.some(
    (one) => one.projectId === project.id && one.employeeId === profile.id,
  )
) {
  await store.saveAssignments([
    ...assignments.filter((one) => one.employeeId !== profile.id),
    { projectId: project.id, employeeId: profile.id },
  ]);
}

if (hired) {
  await store.remember(profile.id, {
    kind: "note",
    text: "この部屋は、Roblox のゲームを作るための部屋です。社員は1人、モデルは deepseek-flash です。",
  });
}

// Best effort at keeping the agent out of the company's folders. The real
// separations are the separate data folder, the separate bridge and the
// filtered tools; these deny rules only stop an accidental look.
const home = homedir();
const deny = [
  path.join(home, ".openceo"),
  path.join(home, "sato", "mind_atlas"),
  path.join(home, "sato", "OpenCEO"),
  path.join(home, ".claude"),
  path.join(home, ".ssh"),
  path.join(home, ".aws"),
  path.join(home, ".gnupg"),
].map((one) => one.replace(/\\/gu, "/"));
const settings = {
  permissions: {
    deny: deny.flatMap((one) => [
      `Read(//${one}/**)`,
      `Edit(//${one}/**)`,
      `Write(//${one}/**)`,
    ]),
  },
};
for (const folder of [workspace, store.roomOf(profile.id)]) {
  await mkdir(path.join(folder, ".claude"), { recursive: true });
  await writeFile(
    path.join(folder, ".claude", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
    "utf8",
  );
}

// What is here, for the start and stop scripts and for the owner to read.
await writeFile(
  path.join(dataDir, "child.json"),
  `${JSON.stringify(
    {
      kind: "openceo-child-room",
      company: company.name,
      employee: {
        id: profile.id,
        name: profile.name,
        agency: profile.agency,
        tool: profile.tool,
        model: profile.model,
      },
      project: { id: project.id, name: project.name, folder: project.folder },
      dataDir,
      workspace,
      ports: {
        web: CHILD_PORTS.web,
        phone: CHILD_PORTS.phone,
        bridge: CHILD_PORTS.bridge,
      },
      nextDist: CHILD_NEXT_DIST,
      createdAt: new Date().toISOString(),
    },
    null,
    2,
  )}\n`,
  "utf8",
);

process.stdout.write(
  [
    "[child] できました。",
    `  部屋の名前: ${company.name}`,
    `  社員: ${profile.name}（${profile.agency} / ${profile.model}）`,
    `  Roblox のフォルダ: ${workspace}`,
    `  記録: ${dataDir}`,
    `  子どもの別PC（同じLAN）のURL: https://<起動元PCのLAN内IP>:${String(CHILD_PORTS.phone)}/`,
    "  起動すると、このPCのLAN内IPが入ったURLを表示します。子どものPCで開いてください。",
    `  DeepSeek の API キー: ${process.env.DEEPSEEK_API_KEY ? "この環境にあります" : "見つかりません（起動する前に DEEPSEEK_API_KEY を入れてください）"}`,
    "  起動: corepack pnpm run child:start",
    "",
  ].join("\n"),
);
