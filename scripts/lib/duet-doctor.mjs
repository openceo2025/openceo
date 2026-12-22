import { clearTimeout, setTimeout } from "node:timers";
// ADR 0197. All identifiers and tool arguments are local constants except the
// transient thread ID and pagination cursor returned by this child process.
import { StringDecoder } from "node:string_decoder";
const status = "mcpServerStatus/list",
  call = "mcpServer/tool/call";
export const probeCode = "await cua.getState({emit:false});";
const object = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const literal = (s) => s?.const ?? (s?.enum?.length === 1 ? s.enum[0] : null);
function resolve(root, input) {
  let s = input;
  for (let i = 0; i < 8 && s; i++) {
    if (s.$ref?.startsWith("#/"))
      s = s.$ref
        .slice(2)
        .split("/")
        .reduce((a, k) => a?.[k], root);
    else if (s.allOf?.length === 1) s = s.allOf[0];
    else return s;
  }
  return null;
}
function accepts(s, t) {
  return (
    s?.type === t ||
    (Array.isArray(s?.type) && s.type.includes(t)) ||
    s?.anyOf?.some((x) => x.type === t)
  );
}
export function compatible(root) {
  const variants = root?.oneOf ?? root?.anyOf;
  if (!Array.isArray(variants)) return false;
  const params = (method) => {
    const matches = variants
      .map((x) => resolve(root, x)?.properties)
      .filter((x) => literal(x?.method) === method);
    if (matches.length !== 1) return null;
    const p = resolve(root, matches[0].params);
    return resolve(root, p?.anyOf?.find((x) => x.type !== "null") ?? p);
  };
  const start = params("thread/start"),
    list = params(status),
    invoke = params(call);
  const fields = invoke?.properties;
  const sandbox = resolve(root, start?.properties?.sandbox);
  return Boolean(
    accepts(start?.properties?.ephemeral, "boolean") &&
    (sandbox?.enum?.includes("read-only") ||
      sandbox?.anyOf?.some((x) =>
        resolve(root, x)?.enum?.includes("read-only"),
      )) &&
    accepts(list?.properties?.threadId, "string") &&
    ["threadId", "server", "tool"].every((k) =>
      accepts(fields?.[k], "string"),
    ) &&
    Object.hasOwn(fields, "arguments") &&
    fields.arguments !== false &&
    (!fields.arguments?.type || fields.arguments.type === "object") &&
    [
      [start, ["sandbox", "ephemeral"]],
      [list, ["threadId"]],
      [invoke, ["server", "tool", "threadId", "arguments"]],
    ].every(([p, keys]) => (p.required ?? []).every((k) => keys.includes(k))),
  );
}
function advertised(tool) {
  const s = tool?.inputSchema,
    p = s?.properties;
  return (
    tool?.name === "js" &&
    s?.type === "object" &&
    p?.code?.type === "string" &&
    p?.title?.type === "string" &&
    (p?.timeout_ms?.type === "integer" || p?.timeout_ms?.type === "number") &&
    Array.isArray(s.required) &&
    s.required.includes("code") &&
    s.required.every((k) => ["code", "title", "timeout_ms"].includes(k))
  );
}
// Resolve only to fixed codes. Never return protocol errors, notifications,
// server configuration, paths, or Computer Use output to the caller.
// Text is untrusted. These are local hints, not MCP error codes. Never
// interpolate a match, an identifier, or a server-provided reason into output.
function rpcFailure(code) {
  switch (code) {
    case -32700:
      return "rpc-parse-error";
    case -32600:
      return "rpc-invalid-request";
    case -32601:
      return "unsupported-method";
    case -32602:
      return "rpc-invalid-params";
    case -32603:
      return "rpc-internal-error";
    default:
      return "request-denied-or-failed";
  }
}

const hints = [
  [
    "tool-policy",
    /\b(?:blocked|denied|disallowed|not allowed|forbidden|restricted) by (?:the |a )?(?:security |organization |sandbox )?policy\b|\bpolicy (?:violation|denied|prohibits)\b|ポリシーにより(?:拒否|禁止|制限)/iu,
  ],
  [
    "tool-permission-denied",
    /\b(?:permission|access|authorization|approval) (?:was |is )?(?:denied|declined|rejected|refused)\b|\b(?:not authorized|unauthorized|insufficient permissions|user denied|user rejected|not permitted to use)\b|(?:許可|承認|アクセス)(?:が|を)?拒否|権限がありません/iu,
  ],
  [
    "tool-approval-required",
    /\b(?:approval|permission|user consent|user confirmation|elicitation) (?:is )?required\b|\brequires? (?:explicit |user )?(?:approval|permission|confirmation|consent)\b|(?:許可|承認|同意)が必要/iu,
  ],
  [
    "tool-timeout",
    /\b(?:timed out|deadline exceeded|timeout expired|etimedout|request timeout|tool timeout)\b|^timeout$|タイムアウト/iu,
  ],
  [
    "tool-context",
    /\b(?:missing|no|without|requires?|must have) (?:an? )?(?:active |current |running |valid )?(?:turn|thread|execution context|session context|context)\b|\b(?:thread|turn|context)(?: id| context)? (?:is |was )?(?:missing|required|not found|not active|unavailable|not set)\b|(?:スレッド|ターン|コンテキスト)(?:が必要|がありません)/iu,
  ],
  [
    "tool-browser-unavailable",
    /\bno (?:supported |available |connected |compatible )?(?:browsers?|browser extensions?) (?:found|available|connected|detected)\b|\b(?:browser(?: extension| integration| bridge)?|chrome extension) (?:is )?(?:not (?:installed|enabled|connected|available|found)|disconnected|unavailable)\b|ブラウザ(?:連携|拡張機能)?(?:がありません|が見つかりません|未接続)/iu,
  ],
  [
    "tool-transport",
    /\b(?:mcp(?: server| client| transport)?|host|transport|connection|desktop bridge) (?:is |was )?(?:not connected|unavailable|disconnected|closed|lost|refused|not running)\b|\b(?:failed to connect to (?:the )?(?:mcp|host)|no connected host|econnrefused|econnreset|broken pipe)\b|ホスト未接続/iu,
  ],
  [
    "tool-initialization",
    /\b(?:repl|runtime|cua_repl|computer use) (?:is )?(?:not initialized|initialization failed|not ready)\b|\bfailed to initialize (?:the )?(?:repl|cua_repl|runtime|computer use)\b|初期化に失敗/iu,
  ],
  [
    "tool-code-format",
    /\b(?:syntaxerror|unexpected token|invalid (?:javascript|code format|tool arguments)|cua is not defined|first (?:invocation|call) must)\b|構文エラー/iu,
  ],
];
function toolFailure(content) {
  if (!Array.isArray(content) || content.length > 32) return "tool-unknown";
  const matches = new Set();
  for (const item of content) {
    if (item?.type !== "text" || typeof item.text !== "string") continue;
    if (item.text.length > 8192) return "tool-unknown";
    const message = item.text.trim().replace(/\s+/gu, " ");
    for (const [label, pattern] of hints)
      if (pattern.test(message)) matches.add(label);
  }
  // An explicit restriction outweighs a secondary operational symptom.
  for (const label of [
    "tool-policy",
    "tool-permission-denied",
    "tool-approval-required",
  ])
    if (matches.has(label)) return label;
  return matches.size === 1 ? matches.values().next().value : "tool-unknown";
}
export function diagnose(child, timeout = 30000) {
  return new Promise((resolveResult) => {
    let done = false,
      phase = "initialize",
      id = 0,
      threadId = "",
      pending = "",
      serverSeen = false;
    const cursors = new Set(),
      decoder = new StringDecoder("utf8");
    const timer = setTimeout(() => finish("timeout"), timeout);
    function finish(code) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending = "";
      threadId = "";
      child.stdin.destroy();
      child.stdout.destroy();
      if (child.exitCode === null) child.kill();
      resolveResult(code);
    }
    function write(value) {
      child.stdin.write(JSON.stringify(value) + "\n");
    }
    function request(method, params) {
      phase = method;
      write({ id: ++id, method, params });
    }
    function message(m) {
      if (!object(m)) return finish("invalid-response");
      if ("method" in m) {
        if (
          "id" in m ||
          /approval|requestUserInput|elicitation|permission/iu.test(m.method)
        )
          return finish("interaction-required");
        if (m.method === "error") return finish("server-error");
        return;
      }
      if (m.id !== id) return finish("invalid-response");
      if ("error" in m) return finish(rpcFailure(m.error?.code));
      const r = m.result;
      if (!object(r)) return finish("invalid-response");
      if (phase === "initialize") {
        if (typeof r.userAgent !== "string") return finish("invalid-response");
        write({ method: "initialized" });
        request("thread/start", { ephemeral: true, sandbox: "read-only" });
      } else if (phase === "thread/start") {
        threadId = r.thread?.id;
        if (
          typeof threadId !== "string" ||
          !threadId ||
          threadId.length > 256 ||
          r.thread?.ephemeral !== true ||
          r.thread?.path !== null ||
          r.sandbox?.type !== "readOnly"
        )
          return finish("isolation-unconfirmed");
        request(status, { threadId });
      } else if (phase === status) {
        if (!Array.isArray(r.data)) return finish("invalid-response");
        for (const entry of r.data) {
          if (entry?.name !== "cua_repl") continue;
          if (serverSeen || !advertised(entry.tools?.js))
            return finish("tool-schema-mismatch");
          serverSeen = true;
        }
        if (r.nextCursor !== undefined && r.nextCursor !== null) {
          const cursor = r.nextCursor;
          if (
            typeof cursor !== "string" ||
            !cursor ||
            cursor.length > 4096 ||
            cursors.has(cursor) ||
            cursors.size >= 15
          )
            return finish("invalid-response");
          cursors.add(cursor);
          request(status, { threadId, cursor });
          return;
        }
        if (!serverSeen) return finish("not-advertised");
        request(call, {
          threadId,
          server: "cua_repl",
          tool: "js",
          arguments: {
            code: probeCode,
            title: "Checking Computer Use availability",
            timeout_ms: 10000,
          },
        });
      } else if (phase === call) {
        if (r.isError === true) return finish(toolFailure(r.content));
        if (r.isError !== false || !Array.isArray(r.content))
          return finish("tool-result-unconfirmed");
        finish("probe-ok");
      }
    }
    child.once("error", () => finish("launch-failed"));
    child.once("close", () => finish("closed"));
    child.stdin.on("error", () => finish("closed"));
    child.stdout.on("error", () => finish("closed"));
    child.stdout.on("data", (chunk) => {
      if (done) return;
      try {
        pending += decoder.write(chunk);
        if (pending.length > 8000000) return finish("response-too-large");
        for (
          let end = pending.indexOf("\n");
          end >= 0 && !done;
          end = pending.indexOf("\n")
        ) {
          const line = pending.slice(0, end);
          pending = pending.slice(end + 1);
          message(JSON.parse(line));
        }
      } catch {
        finish("invalid-response");
      }
    });
    request("initialize", {
      clientInfo: {
        name: "openceo_duet_doctor",
        title: "OpenCEO Duet Doctor",
        version: "1.0.0",
      },
    });
  });
}
