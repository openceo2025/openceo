# OpenCEO

[日本語](README.ja.md)

OpenCEO is a company of AI employees that runs on your own PC. You are the owner. Each employee has a name, a desk and a memory that continues across conversations. The work is real: an employee's turn is a run of Codex or Claude Code in one of your project folders, which OpenCEO starts, follows, pauses when it asks for your approval, and carries on later. The 2D office on the screen shows only what the backend recorded.

**Status: alpha.** It is built and used every day by one person on Windows 11. Read [What runs today](#what-runs-today) before you rely on any part of it.

## Why it exists

An employee is not a model. An employee is a continuous memory; the model and the tool that do the work are a setting on the desk, and who you pay for them is a contract ("agency"). Moving a desk from Codex to Claude Code, or back, changes that setting and keeps the employee, their memory and their projects. The rules that stay the same whichever model is at the desk are the product: who may do what, what needs the owner's approval, what is remembered, and what the owner sees.

## The four repositories

| Repository                                                      | What it is                                                                                                                                | How OpenCEO uses it today                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **OpenCEO** (this one)                                          | The room, the employees, their rules, schedules and approvals                                                                             |                                                                                       |
| [Mind Atlas](https://github.com/openceo2025/mind-atlas)         | A tree-shaped notebook that people and agents share, and the bridge that runs Codex and Claude Code on this machine and records every run | Required. Internal employees run through its bridge; employees keep their notes there |
| [Qolony](https://github.com/openceo2025/qolony)                 | A board for teams, tasks, hours, progress and evaluation on a LAN                                                                         | Not connected yet. Planned as the source of teams, projects and tasks                 |
| [R10 Astra](https://github.com/openceo2025/desktop-task-memory) | A Windows agent that learns procedures from everyday screen operation and repeats them (published as Desktop Task Memory)                 | Employees can read its learned knowledge. Operating the screen is not connected       |

## What runs today

| Area                | Runs                                                                                                                                                                                                                                                                                                                                           | Does not run                                                                                                                                        |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Employees           | Hiring, desks, teams, projects, a conversation with one employee or with everybody, employees asking each other                                                                                                                                                                                                                                |                                                                                                                                                     |
| Real work           | Runs of Codex (through `codex app-server`) and Claude Code, started through the Mind Atlas bridge in a work folder per run                                                                                                                                                                                                                     | Direct calls to a provider's Agent SDK or API                                                                                                       |
| Approvals           | A run that asks for permission stops and waits for the owner; the owner can also let OpenCEO approve everything. An account that shows a check only the owner can pass (a human check, a login) is held for everybody, and not posted to, until the owner lifts it                                                                             | Approvals bound to payments, payouts or store releases (those paths do not exist)                                                                   |
| Keeping work going  | Schedules, carrying on after a plan's limit and handing the work to the team leader, the owner's stop, messages kept while someone is busy, a restart booked for the moment everybody stops, asking the owner one question with buttons, a three-line report every morning and evening, autonomous employees that OpenCEO wakes at an interval | How autonomous employees behave with real models is not verified yet (the tests cover when they are woken and what is reported)                     |
| Memory              | Each employee's notes and the company's log, kept under `~/.openceo` and in Mind Atlas                                                                                                                                                                                                                                                         |                                                                                                                                                     |
| The office          | A room drawn on a 2D canvas that grows downward as you add desks; more rooms, each with its own people, teams and secretary, and a door between them; a lobby that looks over every room, with one list of what waits for you and somebody at its counter; phone access on your LAN with a pairing number                                      | The child's room as a window in the lobby (designed only). Accounts for several owners. Authentication is a development identity plus phone pairing |
| Usage               | The remaining share of each plan's window, where the provider reports it                                                                                                                                                                                                                                                                       | A ledger of money. Costs and balances are not recorded in an auditable form                                                                         |
| Control-plane slice | An offline vertical slice (command, workflow, fixture agent, versioned events, projection) and the same slice on local PostgreSQL and Temporal                                                                                                                                                                                                 | GitHub App, Godot, Stripe, Cloudflare. Daytona and model providers have adapters that only replay records                                           |
| Platforms           | Windows 11                                                                                                                                                                                                                                                                                                                                     | The company launcher on macOS and Linux (untested)                                                                                                  |

Tests passing proves what the tests check. It does not prove provider behaviour, security or usefulness.

### An outside employee

The mailbox instructions below apply to legacy companies. Owners can opt into [native conversation dispatch](docs/decisions/0181-native-conversations.md) instead. The standard server provides [manual delivery from the owner’s PC](docs/decisions/0183-desktop-conversation-panel.md). It never sends to an external service automatically.

**Duet in native conversation mode.** In an adult company, the owner can [register a Duet operator](docs/development/duet-through-openceo.md) for a limited time and scope. A Gmail draft without recipients does not start Duet. The operator cues Duet once in its own conversation. If delivery is unclear, check the same request ID. Do not also deliver it manually or substitute Claude Code. The panel shows the operator’s last recorded balance. It does not fetch it automatically or authorize a new request.

#### Legacy mailbox only

The owner can choose **外の社員（ChatGPT dot）** or **外の社員（Claude Duet）** when hiring. Give each employee its own empty local folder outside repositories and company data. Open **受け箱・直近の回答** on the employee to copy the path and instructions for the selected service. Only individual request text goes into `inbox/<id>.md`. Never include secrets. The service may send this text to the cloud. OpenCEO checks `outbox/<id>.md` for a reply and records a timeout after 24 hours. Replies are unverified. Manage progress, approvals, stopping and usage on the external service. OpenCEO does not start it. [Mailbox rules](docs/decisions/0180-outside-employees.md)

**Before connecting Duet**, use only the Claude Code session for that dedicated mailbox through Remote Control. Stop if it is unavailable. Never use the OpenCEO project session or the company API. Local programs can be treated as the owner by the company API. A folder alone does not isolate them. OpenCEO does not operate Duet or configure Remote Control. In two manual-mode trials, sending and saving each required separate confirmation every time. The coordinator observed one unattended run of a Claude Code in-session schedule and automatic receipt. Long-term operation and recovery after restart remain unverified.

## Try it

**1. The checks, offline.** No account is needed. Node.js 24.19.0 and corepack are.

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm run gate
corepack pnpm run demo:smoke
```

`gate` runs the repository checks, lint, every package's typecheck, tests and build, and the offline slice. Only the install uses the network.

**2. The office on recordings.** No account is needed; run step 1 first, which builds the packages. Employees answer from three hand-written recordings, and the office says so.

```powershell
$env:OPENCEO_COMPANY_BRIDGE = "recorded"
corepack pnpm --filter @openceo/web run dev
```

Open <http://127.0.0.1:3000/>.

**3. The real company.** You need Windows, [Mind Atlas](https://github.com/openceo2025/mind-atlas) checked out next to this folder (as `mind-atlas` or `mind_atlas`, or `MIND_ATLAS_DIR` pointing at it) with its dependencies installed by `npm install`, and at least one of Codex or Claude Code installed and signed in. Python, R10 and Desktop Task Memory are used when they are there and are not needed.

```powershell
corepack pnpm run company:doctor
corepack pnpm run company
```

`company:doctor` only reads: it says whether this PC can start the company and what to run if not. The steps for a PC with Codex only, and the settings for a PC at work (`OPENCEO_PHONE=off` opens nothing on the LAN), are in [installing the company on a PC](docs/development/company-setup.md).

This starts the Mind Atlas bridge, Mind Atlas and the office, and opens the office in the browser. Details are in [local setup](docs/development/setup.md), [the phone](docs/development/phone.md) and [restarting](docs/development/restart-company.md). A walk-through on a PC that never had any of this has not been done yet; what was checked instead is listed at the end of that page.

## Where things are

```text
apps/web                         the office (canvas 2D) and its API routes
packages/integrations/company    the company: employees, turns, approvals, schedules
packages/integrations/mind-atlas the client for Mind Atlas
scripts/company.mjs              starts the bridge, Mind Atlas and the office
packages/domain, contracts,
  application, workflows,
  database, apps/api, apps/worker the control-plane slice (Fastify, Temporal, PostgreSQL)
docs/decisions                   over 120 decision records, most in Japanese
tasks/backlog.json               every task, its scope and its evidence
```

Two things live in this repository. The company (`packages/integrations/company`, `apps/web`) is what is used every day. The control-plane slice is the durable design it is meant to move onto; its invariants are in [AGENTS.md](AGENTS.md) and [the architecture overview](docs/architecture/overview.md).

If you work on Codex, [notes for Codex engineers](docs/for-codex-engineers.md) says how OpenCEO drives `codex app-server` and what it could not find out.

## Safety

- Everything listens on this machine only. The phone's front is the one exception, on your LAN, and a device must be paired with a number shown in the office.
- An employee's run starts with a sandbox mode and an approval policy chosen per project. What it may not do without the owner is asked in the office.
- Records are kept outside the repository, under `~/.openceo` (`OPENCEO_DATA_DIR`).
- Do not put production credentials, personal data or payment data into it. See [SECURITY.md](SECURITY.md).

## Licence

OpenCEO is licensed under `AGPL-3.0-only`; see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md). Other terms are possible by written agreement ([COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)). Contributions need the [CLA](CLA.md). The name is covered by [TRADEMARKS.md](TRADEMARKS.md).
