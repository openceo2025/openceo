import assert from "node:assert/strict";
import test from "node:test";
import { windowsInspection } from "./dot-private.ts";

const root = "C:\\Windows";
const home = root + "\\System32\\WindowsPowerShell\\v1.0";
const local = "C:\\example\\Local";
const folder = local + "\\私用 & (example)";
const parent = { sYsTeMrOoT: root, WiNdIr: root, lOcAlApPdAtA: local };
test("Windows 5.1 verifier inherits neither pwsh module paths nor unrelated secrets", () => {
  const hostile = Object.freeze({
    ...parent,
    PATH: "X:\\fake",
    Path: "Y:\\fake",
    psmodulepath: "X:\\fake",
    PSModulePath: "Y:\\fake",
    PSHOME: "X:\\fake",
    COMSPEC: "X:\\fake",
    USERPROFILE: "Y:\\fake",
    PROFILE: "fake",
    NODE_OPTIONS: "fake",
    OPENCEO_CHECK_DOT: "fake",
    openceo_check_prior: "fake",
    EXAMPLE_PRIVATE_VALUE: "hidden",
  });
  const plan = windowsInspection(hostile, folder, 47);
  assert.deepEqual(plan, windowsInspection(parent, folder, 47));
  assert.equal(plan.file, home + "\\powershell.exe");
  assert.equal(plan.options.cwd, home);
  assert.deepEqual(plan.options.env, {
    SystemRoot: root,
    windir: root,
    PSModulePath: home + "\\Modules",
    OPENCEO_CHECK_DOT: folder,
    OPENCEO_CHECK_PRIOR: "47",
  });
  assert.deepEqual(plan.args.slice(0, 3), [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
  ]);
  const script = plan.args[3]!;
  assert.ok(!script.includes(folder));
  // CimCmdlets runs Set-Alias during initialization in Windows PowerShell 5.1.
  const loaded = new Set<string>();
  const order = script.match(/foreach\(\$module in @\(([^)]+)\)/u)![1]!;
  for (const name of order.replaceAll("'", "").split(",")) {
    if (name === "CimCmdlets")
      assert.ok(loaded.has("Microsoft.PowerShell.Utility"));
    loaded.add(name);
  }
  assert.deepEqual(
    [...loaded],
    [
      "Microsoft.PowerShell.Utility",
      "Microsoft.PowerShell.Management",
      "Microsoft.PowerShell.Security",
      "CimCmdlets",
    ],
  );
  assert.ok(
    script.includes(
      "Get-Command -Name Set-Alias -CommandType Cmdlet -ErrorAction Stop",
    ),
  );
  assert.ok(script.includes("$aliasCommand.ModuleName -ne $module"));
  assert.ok(
    script.includes("Microsoft.PowerShell.Core\\Import-Module -Name $manifest"),
  );
  assert.ok(script.includes("$PSModuleAutoLoadingPreference='None'"));
  assert.ok(
    script.includes(
      "Microsoft.PowerShell.Security\\Get-Acl -LiteralPath $item -ErrorAction Stop",
    ),
  );
  assert.ok(
    script.includes("CimCmdlets\\Get-CimInstance -ClassName Win32_Share"),
  );
  for (const part of [
    "ReparsePoint",
    "GetOwner",
    "GetAccessRules",
    "ObjectInherit",
    "GetProcessById",
    "NTFS",
    "LocalApplicationData",
  ])
    assert.ok(script.includes(part), part);
  assert.equal(hostile.PSModulePath, "Y:\\fake");
});
test("Windows 5.1 verifier rejects redirected executables and ambiguous roots before launch", () => {
  for (const bad of [
    {},
    { ...parent, sYsTeMrOoT: "X:\\fake" },
    { ...parent, WiNdIr: "C:\\Windows\\..\\fake" },
    { ...parent, SystemRoot: root },
    { ...parent, LOCALAPPDATA: local },
  ]) {
    assert.throws(() => windowsInspection(bad, folder, 1));
  }
  for (const path of [
    "C:\\example\\other",
    "\\\\example\\share\\box",
    local + "\\..\\Local\\box",
    local + "\\sub\\box",
    local + "\\box:stream",
  ]) {
    assert.throws(() => windowsInspection(parent, path, 1));
  }
  assert.throws(() => windowsInspection(parent, folder, -1));
});
