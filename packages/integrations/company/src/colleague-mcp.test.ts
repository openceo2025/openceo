import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, type IncomingMessage } from "node:http";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * The colleague tools' MCP server (ADR 0063), run as the real process
 * against a stand-in company server on loopback. Fixed here: it lists the
 * two tools, sends the run's token with every call, and hands the
 * colleague's answer (or why there is none) back to the agent.
 */

const SCRIPT = fileURLToPath(new URL("./colleague-mcp.ts", import.meta.url));

function bodyOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
    });
    request.on("end", () =>
      resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {}),
    );
  });
}

test("the colleague tools call the company with the run's token and pass the answer on", async () => {
  const seen: { path: string; token: string; body: Record<string, unknown> }[] =
    [];
  const server = createServer((request, response) => {
    void bodyOf(request).then((body) => {
      seen.push({
        path: request.url ?? "",
        token: String(request.headers["x-openceo-run-token"] ?? ""),
        body,
      });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify(
          request.url === "/api/company/tool"
            ? body["tool"] === "assign_work"
              ? { answered: true, reply: "アオイが始めました。", reason: "" }
              : body["tool"] === "read_org_table"
                ? { text: "組織表（2 行、B 列まで）\n| 1 | 担当 | やること |" }
                : {
                    adopted: true,
                    id: "P1",
                    text: "会社のやり方 P1 になりました。",
                  }
            : request.url === "/api/company/colleagues"
              ? {
                  colleagues: [
                    {
                      name: "アオイ",
                      title: "リサーチ担当",
                      inOrgTable: ["B4"],
                      available: true,
                      why: "",
                    },
                  ],
                }
              : body["name"] === "アオイ"
                ? { answered: true, reply: "3社まとめました。", reason: "" }
                : {
                    answered: false,
                    reply: "",
                    reason: "その同僚はいません。",
                  },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      ...process.env,
      OPENCEO_ORIGIN: `http://127.0.0.1:${String(port)}`,
      OPENCEO_RUN_TOKEN: "token-for-sora-0000000000",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = new Map<number, (value: Record<string, unknown>) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as { id: number };
      answers.get(message.id)?.(message as unknown as Record<string, unknown>);
    }
  });
  let next = 1;
  const ask = (method: string, params: unknown = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = next++;
      answers.set(id, resolve);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  const text = (message: Record<string, unknown>) =>
    ((message["result"] as { content?: { text: string }[] }).content ?? [])[0]
      ?.text ?? "";
  try {
    await ask("initialize");
    const listed = (await ask("tools/list"))["result"] as {
      tools: { name: string; description: string }[];
    };
    assert.deepEqual(
      listed.tools.map((one) => one.name),
      [
        "retire_posting_principles",
        "read_posting_learning_batch",
        "read_account_posting_experience",
        "publisher_reconcile_publication",
        "publisher_record_observation",
        "link_work_graph_run",
        "retire_learning_candidate",
        "promote_learning_candidate",
        "write_learning_candidate",
        "read_learning_batch",
        "check_work_graph_node",
        "advance_work_graph",
        "read_work_graph",
        "create_work_graph",
        "publisher_intake_request",
        "publisher_review_request",
        "publisher_list_requests",
        "publisher_get_request",
        "publisher_claim_request",
        "publisher_submit_draft",
        "publisher_publish",
        "publisher_block_request",
        "list_colleagues",
        "talk_to_colleague",
        "list_projects",
        "set_my_effort",
        "add_project",
        "create_project",
        "schedule_later",
        "list_my_schedules",
        // Stopping without losing it (ADR 0109).
        "pause_schedule",
        "cancel_schedule",
        "assign_project",
        "set_role",
        "read_org_table",
        "edit_org_table",
        "set_team",
        "assign_work",
        "note_my_duty",
        "forget_my_duty",
        "record_schedule_result",
        "read_work_state",
        "write_work_state",
        "note_posting_kpi",
        "read_posting_experience",
        "note_post_experience",
        "record_post_result",
        "write_posting_principles",
        "note_my_wait",
        "clear_my_wait",
        "ask_owner",
        "hold_account",
        "reserve_foundation",
        "release_foundation",
        "open_preview",
        "publish_report",
        "list_practices",
        "propose_improvement",
        "retire_practice",
      ],
    );
    // Posting again is Publisher's to allow, only for a stop before the
    // publish click and within the owner's words (ADR 0100, 2026-11-06).
    const publish =
      listed.tools.find((one) => one.name === "publisher_publish")
        ?.description ?? "";
    assert.match(publish, /Never retry after an ambiguous outcome/u);
    assert.match(publish, /retryable\), at most 3 sends/u);
    // The owner's one posting level, not destinations and daily counts (ADR 0130).
    assert.match(publish, /確認なしで発信できる/u);
    assert.match(publish, /禁止 never posts/u);
    const review =
      listed.tools.find((one) => one.name === "publisher_review_request")
        ?.description ?? "";
    assert.match(
      review,
      /posting: 禁止 \/ 承認が必要 \/ 確認なしで発信できる/u,
    );
    assert.doesNotMatch(review, /delegation: destinations/u);
    assert.match(
      text(await ask("tools/call", { name: "list_colleagues", arguments: {} })),
      /リサーチ担当/u,
    );
    const answered = await ask("tools/call", {
      name: "talk_to_colleague",
      arguments: { name: "アオイ", message: "競合を調べて" },
    });
    assert.equal(text(answered), "3社まとめました。");
    const missing = await ask("tools/call", {
      name: "talk_to_colleague",
      arguments: { name: "ゴースト", message: "x" },
    });
    assert.equal((missing["result"] as { isError: boolean }).isError, true);
    assert.match(text(missing), /いません/u);
    const assigned = await ask("tools/call", {
      name: "assign_work",
      arguments: { name: "アオイ", project: "野菜カード", request: "直して" },
    });
    assert.equal(text(assigned), "アオイが始めました。");
    // The organization table reads as the sheet, not as JSON (CO-084).
    assert.equal(
      text(await ask("tools/call", { name: "read_org_table", arguments: {} })),
      "組織表（2 行、B 列まで）\n| 1 | 担当 | やること |",
    );
    const proposed = await ask("tools/call", {
      name: "propose_improvement",
      arguments: { scope: "practice", text: "朝に書く", reason: "忘れた" },
    });
    assert.match(text(proposed), /"id": "P1"/u);
    assert.deepEqual(seen.at(-1)?.body, {
      tool: "propose_improvement",
      args: { scope: "practice", text: "朝に書く", reason: "忘れた" },
    });
    assert.ok(seen.every((one) => one.token === "token-for-sora-0000000000"));
    assert.deepEqual(seen[1]?.body, {
      name: "アオイ",
      message: "競合を調べて",
    });
  } finally {
    child.kill();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the child's room offers only the tools that work on its one folder", async () => {
  // No company server is reached: the point here is what the process offers
  // and refuses before any call goes out (ADR 0091).
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      ...process.env,
      OPENCEO_ORIGIN: "http://127.0.0.1:9",
      OPENCEO_RUN_TOKEN: "token-for-robby-000000000",
      OPENCEO_CHILD_ROOM: "1",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = new Map<number, (value: Record<string, unknown>) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as { id: number };
      answers.get(message.id)?.(message as unknown as Record<string, unknown>);
    }
  });
  let next = 1;
  const ask = (method: string, params: unknown = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = next++;
      answers.set(id, resolve);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  try {
    await ask("initialize");
    const listed = (await ask("tools/list"))["result"] as {
      tools: { name: string }[];
    };
    assert.deepEqual(
      listed.tools.map((one) => one.name),
      [
        "list_projects",
        "set_my_effort",
        "schedule_later",
        "list_my_schedules",
        "pause_schedule",
        "cancel_schedule",
        "assign_work",
      ],
    );
    for (const name of [
      "add_project",
      "set_role",
      "talk_to_colleague",
      "read_org_table",
      "edit_org_table",
      "set_team",
    ]) {
      const refused = await ask("tools/call", {
        name,
        arguments: { name: "ほか", project: "ほか", request: "x" },
      });
      const result = refused["result"] as {
        isError: boolean;
        content: { text: string }[];
      };
      assert.equal(result.isError, true, name);
      assert.match(result.content[0]?.text ?? "", /この部屋では/u, name);
    }
  } finally {
    child.kill();
  }
});

test("a run's role leaves out the tools it does not use, and refuses them (CO-139)", async () => {
  const child = spawn(process.execPath, [SCRIPT], {
    env: {
      ...process.env,
      OPENCEO_ORIGIN: "http://127.0.0.1:9",
      OPENCEO_RUN_TOKEN: "token-for-asahi-00000000",
      OPENCEO_TOOLS_OFF: "set_team,edit_org_table,publisher_publish",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const answers = new Map<number, (value: Record<string, unknown>) => void>();
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line) as { id: number };
      answers.get(message.id)?.(message as unknown as Record<string, unknown>);
    }
  });
  let next = 1;
  const ask = (method: string, params: unknown = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = next++;
      answers.set(id, resolve);
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  try {
    await ask("initialize");
    const listed = (await ask("tools/list"))["result"] as {
      tools: { name: string }[];
    };
    const names = listed.tools.map((one) => one.name);
    for (const off of ["set_team", "edit_org_table", "publisher_publish"])
      assert.ok(!names.includes(off), off);
    for (const on of ["assign_work", "talk_to_colleague", "set_role"])
      assert.ok(names.includes(on), on);
    const refused = (
      await ask("tools/call", { name: "set_team", arguments: { name: "x" } })
    )["result"] as { isError: boolean; content: { text: string }[] };
    assert.equal(refused.isError, true);
    assert.match(refused.content[0]?.text ?? "", /役割の回には渡していません/u);
  } finally {
    child.kill();
  }
});
