# Installing the company on a PC

日本語は [company-setup.ja.md](company-setup.ja.md)。

How to start the real company on a Windows PC that has Codex and nothing else of ours. The decision behind it is [ADR 0152](../decisions/0152-a-company-on-a-pc-with-codex-only.md).

**What has and has not been checked is at the end. A walk-through on a PC that never had any of this has not been done yet.**

## What you need

| Needed                                        | Why                                                                     |
| --------------------------------------------- | ----------------------------------------------------------------------- |
| Windows 11, PowerShell, Git                   | The launcher has only been used on Windows.                             |
| Node.js `24.19.0` (it brings corepack)        | The version in `.node-version`.                                         |
| Codex (the desktop app or the CLI), signed in | Employees on an OpenAI contract work through `codex app-server`.        |
| The network, for the install and first start  | Packages come from npm. After that only the model's provider is called. |

Not needed: Claude Code (one of Codex and Claude Code is enough), Python, R10, Desktop Task Memory, a database, Docker, a cloud account of ours.

## Steps

**1. Two folders, side by side.**

```powershell
git clone https://github.com/openceo2025/openceo.git
git clone https://github.com/openceo2025/mind-atlas.git
```

Mind Atlas is found next to OpenCEO as `mind-atlas` or `mind_atlas`. Anywhere else, set `MIND_ATLAS_DIR`.

**2. Mind Atlas's packages.** With npm, not pnpm.

```powershell
cd mind-atlas
npm install
cd ..
```

**3. OpenCEO's packages.**

```powershell
cd openceo
corepack pnpm install --frozen-lockfile
```

**4. Ask whether the PC is ready.** It reads only; it installs, starts and changes nothing.

```powershell
corepack pnpm run company:doctor
```

Every line is `[ok]`, `[missing]` or `[optional]`. A `[missing]` line says what to run. `[optional]` lines are things that are not there and need not be.

**5. Start.**

```powershell
corepack pnpm run company
```

The first start builds the office and installs two pinned packages (`agent-desktop` 1.2.0, `@colbymchenry/codegraph` 1.6.2) into `artifacts/run-tools`, so it takes a few minutes and needs the network. Then the office opens at <http://localhost:3000/>. Ctrl+C stops everything.

## On a PC in somebody else's network

Three settings matter on a PC at work. Set them in the window before step 5.

```powershell
$env:OPENCEO_PHONE = "off"
$env:OPENCEO_UPDATE_TOOLS = "0"
```

- `OPENCEO_PHONE=off` — the office does not open the phone's HTTPS front on the LAN. Everything then listens on `127.0.0.1` only (the office on 3000, Mind Atlas on 5173, its bridge on 8787). Without it the front is opened on port 3443 for phones paired with a number shown in the office.
- `OPENCEO_UPDATE_TOOLS=0` — the start does not run `winget upgrade` for Claude Code.
- `OPENCEO_DATA_DIR` — where the company's records are kept; `~/.openceo` if not set.

**The records are the data of whoever owns the work.** On a PC at work they are the employer's: employees' conversations, memories, approvals and the notebook. They stay on that PC. Do not copy them to a PC where OpenCEO is developed, and do not put a company's procedures, data or tasks into this public repository; they belong in that company's own private repository.

## What is optional

| Add                                                                                                                      | What it gives                                             | It also needs |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ------------- |
| Claude Code, signed in                                                                                                   | Employees on an Anthropic contract                        |               |
| [Desktop Task Memory](https://github.com/openceo2025/desktop-task-memory) cloned next to OpenCEO, or `OPENCEO_ASTRA_DIR` | What it learned from watched work, given to each work run | Python        |
| R10 next to OpenCEO as `r10`, or `OPENCEO_R10_DIR` (not published)                                                       | R10's memory, its pet and its receiver                    | Python        |

The start says which of these are on:

```text
[features] R10 memory: off (no R10 folder on this PC; OPENCEO_R10_DIR names one)
[features] Desktop Task Memory knowledge: off (no folder on this PC; OPENCEO_ASTRA_DIR names one)
```

## Checked, and not checked

Checked (2026-12-06, on the PC OpenCEO is developed on):

- The start's preparation, run as a PC without Python and with neither R10 nor Desktop Task Memory next to the repository, finishes and says both are off.
- The office started with `OPENCEO_PHONE=off` on a spare port, on recordings: it listened on `127.0.0.1` only, and nothing was opened on the phone's port.
- The gate, run from a folder without `node_modules/.corepack-bin`, made it and passed.
- Tests: a run is given two adapters instead of four on such a PC and does not fail; the doctor calls a PC with Codex only ready; Mind Atlas and Desktop Task Memory are found under the names a clone gives them.

Not checked:

- A walk-through of steps 1 to 5 on a PC that never had any of this.
- Codex under an Enterprise workspace's managed configuration, and the first initialisation of Codex's Windows sandbox on a managed PC.
- An install behind a corporate proxy.
- Whether a company's own rules allow each of the above. That is for the company to decide.

If a step fails on your PC, the line it printed and the output of `company:doctor` are what an issue needs. Leave out names, addresses and anything of your employer's.
