import assert from "node:assert/strict";
import { test } from "node:test";

import { commandRead, kindOf, onlyReads } from "./reading.ts";

/**
 * Reading through a shell (CO-011, ADR 0056).
 *
 * Fixed here: a command that only reads is a read of the file it names, inside
 * the room; anything that could write, run another program, or that this
 * parser does not follow is not a read; and nothing of the command line but
 * the reader's name and the relative path comes out.
 */

const ROOM = "C:\\Users\\owner\\.openceo\\rooms\\sora";

const read = (command: unknown, cwd: unknown = ROOM) =>
  commandRead(command, cwd, ROOM);

test("a literal local cd can prefix reads only, without inheriting project-check privileges", () => {
  for (const command of [
    "cd 'C:/Users/owner/作業 フォルダ' && sed -n '1,90p' report.md",
    "cd /c/work && wc -l notes.md | grep -i total | head -5",
    "cd ./docs && ls -la | head -n 15",
    "cd ./docs; ls --time-style=long-iso 2>/dev/null; echo latest; grep -A 1 status notes",
    "Get-FileHash -LiteralPath 'C:/work/report.md' | Select-Object Hash",
  ])
    assert.equal(kindOf(command), "read", command);
  for (const command of [
    "cd .. && npm test",
    "cd .. && git push",
    "cd .. && grep --pre=./run.sh x report.md",
    "cd .. && sed -n '1w other' report.md",
    "cd .. && bash -c 'cat notes.md'",
    "cd .. && cat notes.md > written.md",
    "cd ..; ls 2>/dev/null; echo visible > report.md",
    "cd .. && cat notes.md | tee written.md",
    "cd .. && cat notes.md && npm test",
    "cd //server/share && ls",
    "cd $(pwd) && ls",
  ])
    assert.equal(kindOf(command), null, command);
});

test("plain readers name the file they read, relative to the room", () => {
  assert.deepEqual(read("cat CONSTITUTION.md"), {
    tool: "cat",
    path: "CONSTITUTION.md",
  });
  assert.deepEqual(read("cat -n docs/plan.md"), {
    tool: "cat",
    path: "docs/plan.md",
  });
  assert.deepEqual(read("head -n 40 memory/notes.md"), {
    tool: "head",
    path: "memory/notes.md",
  });
  assert.deepEqual(read("sed -n '1,200p' 'docs/会議 メモ.md'"), {
    tool: "sed",
    path: "docs/会議 メモ.md",
  });
  assert.deepEqual(read("rg -n 'TODO|FIXME' src"), { tool: "rg", path: "src" });
  assert.deepEqual(read("rg --files docs"), { tool: "rg", path: "docs" });
  assert.deepEqual(read("grep -rn needle"), { tool: "grep", path: null });
  assert.deepEqual(read("ls"), { tool: "ls", path: null });
  assert.deepEqual(read("Get-Content -Raw -Path 野菜カード/ルール.md"), {
    tool: "Get-Content",
    path: "野菜カード/ルール.md",
  });
  assert.deepEqual(read("gc CLAUDE.md -TotalCount 50"), {
    tool: "Get-Content",
    path: "CLAUDE.md",
  });
});

test("the shells Codex wraps its commands in are looked through", () => {
  assert.deepEqual(read(["bash", "-lc", "cat AGENTS.md"]), {
    tool: "cat",
    path: "AGENTS.md",
  });
  assert.deepEqual(read("/bin/bash -lc 'sed -n 1,80p docs/a.md'"), {
    tool: "sed",
    path: "docs/a.md",
  });
  assert.deepEqual(
    read(
      '"C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "Get-Content -Raw CONSTITUTION.md | Select-Object -First 80"',
    ),
    { tool: "Get-Content", path: "CONSTITUTION.md" },
  );
  assert.deepEqual(read("pwsh -c 'type memory/notes.md'"), {
    tool: "Get-Content",
    path: "memory/notes.md",
  });
  assert.deepEqual(read("cmd /c type README.md"), {
    tool: "Get-Content",
    path: "README.md",
  });
  assert.deepEqual(read("cat a.md 2>/dev/null && wc -l a.md"), {
    tool: "cat",
    path: "a.md",
  });
  assert.deepEqual(read("rg needle src 2>&1 | head -n 20"), {
    tool: "rg",
    path: "src",
  });
});

test("a path is kept only inside the room, wherever the command ran", () => {
  assert.equal(
    read("cat C:\\Users\\owner\\.openceo\\rooms\\sora\\docs\\a.md", null)?.path,
    "docs/a.md",
  );
  assert.equal(
    read("cat a.md", "C:\\Users\\owner\\.openceo\\rooms\\sora\\docs")?.path,
    "docs/a.md",
  );
  assert.equal(read("cat ../other/secret.md")?.path, null);
  assert.equal(read("cat C:/Users/owner/日記.md")?.path, null);
  assert.equal(read("cat ~/.ssh/id_ed25519")?.path, null);
  assert.equal(read("cat docs/*.md")?.path, null);
  // Still a read: the employee goes to a shelf, just not a named one.
  assert.equal(read("cat ../other/secret.md")?.tool, "cat");
});

test("anything that could write or run something else is not a read", () => {
  for (const command of [
    "cat a.md > b.md",
    "cat a.md >> b.md",
    "cat < a.md",
    "sed -i 's/a/b/' a.md",
    "sed -ni '1p' a.md",
    "rg --pre ./run.sh needle",
    "find . -name '*.md' -delete",
    "find . -exec rm {} ;",
    "cat a.md | sort -o b.md",
    "cat a.md | tee b.md",
    "cat a.md | sh",
    "cat $(echo a.md)",
    'cat "$(echo a.md)"',
    "cat `echo a.md`",
    "cat a.md & rm b.md",
    "cat a.md; rm b.md",
    "cat a.md && git commit -m x",
    "Get-Content a.md | Set-Content b.md",
    "Get-Content a.md | ForEach-Object { $_ }",
    "Get-Content a.md | Out-File b.md",
    "bash -lc 'cat a.md' extra",
    "bash -lc 'cat a.md > b.md'",
    "pwsh -Command 'Remove-Item a.md'",
    "echo hello",
    "python -c 'print(1)'",
    "npm test",
    "sed -n",
    "cat 'unterminated",
    "cat a.md\nrm b.md",
    "",
  ]) {
    assert.equal(read(command), null, command);
  }
  assert.equal(read(42), null);
  assert.equal(read(["cat", 42]), null);
  assert.equal(read(null), null);
});

test("nothing of the command line but the reader and the path comes out", () => {
  const out = read("rg -n 'canary-77-secret' docs/plan.md 2>/dev/null");
  assert.deepEqual(out, { tool: "rg", path: "docs/plan.md" });
  assert.equal(JSON.stringify(out).includes("canary"), false);
});

test("work lets through a command that only reads, and nothing else (ADR 0068)", () => {
  const pwsh = '"C:\\Users\\x\\pwsh.exe" -NoProfile -Command';
  for (const reads of [
    `${pwsh} 'Get-Content -LiteralPath todo.js -Raw'`,
    `${pwsh} "rg -n -i \\"todo-cli\\" README.md"`,
    `${pwsh} 'Get-ChildItem -Force -Recurse -File | Select-Object -ExpandProperty FullName'`,
    `${pwsh} 'git status --short'`,
    `${pwsh} 'git -C "C:/work/todo" diff -- todo.js'`,
    "git --no-pager log --oneline -5",
    "bash -lc 'cat a.txt | head -n 5'",
  ]) {
    assert.equal(onlyReads(reads), true, reads);
  }
  for (const acts of [
    "npm test",
    "node --test",
    `${pwsh} 'Set-Content a.txt x'`,
    `${pwsh} 'Get-ChildItem | Where-Object { $_.Name }'`,
    `${pwsh} 'Get-Content a.txt > b.txt'`,
    "git commit -m x",
    "git push",
    "git -c core.pager=evil log",
    "git diff --output=x.txt",
    "git diff --ext-diff",
    "sed -i s/a/b/ a.txt",
    "rg --pre evil x",
    "cat a.txt; rm a.txt",
    "find . -delete",
    "",
  ]) {
    assert.equal(onlyReads(acts), false, acts);
  }
});

test("the ways Codex reads on Windows pass, and running something still asks", () => {
  const pwsh = '"C:\\x\\pwsh.exe" -Command';
  for (const reads of [
    // The preference, headings between reads, and PowerShell's `n escape.
    `${pwsh} '$ErrorActionPreference='"'Stop'; Get-Content -Raw -Encoding UTF8 todo.js; Get-Content -Raw cli.js"`,
    `${pwsh} 'Get-Content -Raw README.md; Write-Output "\`n--- files ---"; rg --files; git status --short'`,
    `${pwsh} 'git -c safe.directory=C:/work/todo status --short; git -c safe.directory=C:/work/todo diff --no-index -- NUL cli.js'`,
    `${pwsh} 'Test-Path todo.json'`,
  ]) {
    assert.equal(onlyReads(reads), true, reads);
  }
  for (const acts of [
    `${pwsh} 'npm.cmd test'`,
    `${pwsh} '$ErrorActionPreference='"'Stop'; node cli.js add milk"`,
    `${pwsh} 'Write-Output "$(Remove-Item x)"'`,
    `${pwsh} 'git -c core.fsmonitor=evil status'`,
    `${pwsh} '$x=1; Get-Content a.txt'`,
    `${pwsh} 'Get-ChildItem | ForEach-Object { $_.FullName }'`,
    "bash -lc 'echo \"`rm -rf x`\"'",
  ]) {
    assert.equal(onlyReads(acts), false, acts);
  }
});

test("tests and the project's own scripts are checks; anything else is not (ADR 0069)", () => {
  const pwsh = '"C:\\x\\pwsh.exe" -NoProfile -Command';
  for (const check of [
    `${pwsh} 'npm.cmd test'`,
    "npm test -- --grep add",
    "pnpm run test:unit",
    "node --test",
    "node --test --test-name-pattern=add src/todo.test.js",
    `${pwsh} 'node cli.js add 牛乳'`,
    `${pwsh} '$ErrorActionPreference='"'Stop'; node cli.js list; Get-Content -Raw todo.json"`,
    "node src/tools/demo.mjs",
  ]) {
    assert.equal(kindOf(check), "check", check);
  }
  assert.equal(kindOf("git status"), "read");
  for (const other of [
    "npm install",
    "npm run build",
    "npm test --registry=http://evil",
    "npx vitest",
    "node -e \"require('fs').rmSync('x')\"",
    "node --require ./evil.js cli.js",
    "node ../outside.js",
    "node C:/other/script.js",
    "node /etc/script.js",
    "node cli.js > out.txt",
    "python script.py",
  ]) {
    assert.equal(kindOf(other), null, other);
  }
});
