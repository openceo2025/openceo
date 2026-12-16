import assert from "node:assert/strict";
import test from "node:test";

import type { AttentionNote } from "./attention.ts";
import {
  NtfyPush,
  WindowsToasts,
  attentionSettingsFrom,
  isNtfyServer,
  isNtfyTopic,
  ntfyMessage,
  toastXml,
} from "./attention-channels.ts";

/** Where a call reaches the owner: the PC's toasts and the phone's pushes. */

const note = (over: Partial<AttentionNote> = {}): AttentionNote => ({
  key: "approval:e1:req-1",
  kind: "approval",
  title: "ナオが許可を待っています",
  body: "オフィスを開いて確かめてください。",
  urgent: false,
  count: 1,
  detail: "",
  employeeId: "e1",
  ...over,
});

const TOPIC = "openceo-abcdefghijklmnopqrstuvwxyz012345";

test("a toast opens the office, and an urgent one stays as a reminder", () => {
  const plain = toastXml(note(), "http://localhost:3000/");
  // Opening it opens this call's talk (CO-076).
  assert.match(
    plain,
    /launch="http:\/\/localhost:3000\/#call=approval%3Ae1%3Areq-1" activationType="protocol">/u,
  );
  // The owner's words show on the PC's toast only when there are some.
  assert.equal((plain.match(/<text>/gu) ?? []).length, 2);
  assert.match(
    toastXml(
      note({ detail: "依頼:「記事を出して」" }),
      "http://localhost:3000/",
    ),
    /<text>依頼:「記事を出して」<\/text>/u,
  );
  assert.doesNotMatch(plain, /scenario=/u);
  const urgent = toastXml(note({ urgent: true }), "http://localhost:3000/");
  assert.match(urgent, /scenario="reminder"/u);
  assert.match(urgent, /<action content="オフィスを開く"/u);
  // Words are text, never markup.
  assert.match(
    toastXml(note({ title: `<b>&"'` }), "http://localhost:3000/"),
    /<text>&lt;b&gt;&amp;&quot;&apos;<\/text>/u,
  );
});

test("touching a decision's notification opens its own page, on the PC and on the phone (ADR 0175)", () => {
  const decision = note({ key: "decision:e1:d-1", kind: "decision" });
  const toast = toastXml(decision, "http://localhost:3000/");
  assert.match(
    toast,
    /launch="http:\/\/localhost:3000\/report\/d-1\/" activationType="protocol"/u,
  );
  assert.match(toast, /<action content="判断ページを開く"/u);
  assert.equal(
    ntfyMessage(
      decision,
      { server: "https://ntfy.sh", topic: TOPIC },
      "https://100.64.0.2:3443/",
    )["click"],
    "https://100.64.0.2:3443/report/d-1/",
  );
});

test("the PC's toast is shown by Windows PowerShell, its words passed without any shell quoting", async () => {
  const runs: { command: string; args: readonly string[] }[] = [];
  const toasts = new WindowsToasts({
    office: "http://localhost:3000/",
    runner: async (command, args) => {
      runs.push({ command, args });
      return { code: 0 };
    },
  });
  await toasts.send(note({ title: "ナオ's 'test' & more" }));
  assert.equal(runs[0]?.command, "powershell.exe");
  const args = runs[0]?.args ?? [];
  assert.equal(args.at(-2), "-EncodedCommand");
  const script = Buffer.from(args.at(-1) ?? "", "base64").toString("utf16le");
  assert.match(script, /ToastNotificationManager/u);
  // A quote in the words is markup-escaped first, so the PowerShell string
  // never ends early.
  assert.match(script, /ナオ&apos;s &apos;test&apos; &amp; more/u);
  assert.doesNotMatch(script, /ナオ's 'test'/u);

  const failing = new WindowsToasts({
    office: "http://localhost:3000/",
    runner: async () => ({ code: 1 }),
  });
  await assert.rejects(failing.send(note()), /attention\.toast_failed/u);
});

test("an urgent push is priority 5; the topic is never in an error", async () => {
  const settings = { server: "https://ntfy.sh", topic: TOPIC };
  assert.deepEqual(
    ntfyMessage(note({ urgent: true }), settings, "https://100.64.0.2:3443/"),
    {
      topic: TOPIC,
      title: "ナオが許可を待っています",
      message: "オフィスを開いて確かめてください。",
      priority: 5,
      tags: ["rotating_light"],
      click: "https://100.64.0.2:3443/#call=approval%3Ae1%3Areq-1",
    },
  );
  assert.equal(ntfyMessage(note(), settings, "")["priority"], 4);
  assert.equal(
    ntfyMessage(note({ kind: "reply" }), settings, "")["priority"],
    3,
  );
  // A morning or evening report stops nobody: as quiet as a reply (ADR 0153).
  assert.equal(
    ntfyMessage(note({ kind: "digest" }), settings, "")["priority"],
    3,
  );
  assert.equal("click" in ntfyMessage(note(), settings, ""), false);
  // The owner's words never leave this PC.
  assert.doesNotMatch(
    JSON.stringify(
      ntfyMessage(note({ detail: "依頼:「秘密」" }), settings, ""),
    ),
    /秘密/u,
  );

  const posts: { url: string; body: string }[] = [];
  const push = new NtfyPush({
    settings: async () => settings,
    click: () => "",
    fetcher: async (url, init) => {
      posts.push({ url, body: init.body });
      return { ok: posts.length === 1, status: posts.length === 1 ? 200 : 429 };
    },
  });
  await push.send(note());
  assert.equal(posts[0]?.url, "https://ntfy.sh");
  assert.equal(JSON.parse(posts[0]?.body ?? "{}").topic, TOPIC);
  await assert.rejects(push.send(note()), (error: unknown) => {
    const message = String((error as Error).message);
    return (
      /attention\.ntfy_failed:429/u.test(message) && !message.includes(TOPIC)
    );
  });
  // Off: nothing is sent.
  const off = new NtfyPush({
    settings: async () => null,
    click: () => "",
    fetcher: async () => {
      throw new Error("must not be called");
    },
  });
  await off.send(note());
});

test("settings take only a long topic and an https server; anything odd is off", () => {
  assert.equal(isNtfyTopic(TOPIC), true);
  assert.equal(isNtfyTopic("short"), false);
  assert.equal(isNtfyTopic(`${TOPIC}/../x`), false);
  assert.equal(isNtfyServer("https://ntfy.example.org"), true);
  assert.equal(isNtfyServer("http://localhost:8080"), true);
  for (const bad of [
    "http://ntfy.sh",
    "https://user:pass@ntfy.sh",
    "https://ntfy.sh/?x=1",
    "ftp://ntfy.sh",
    "",
  ]) {
    assert.equal(isNtfyServer(bad), false, bad);
  }
  assert.deepEqual(attentionSettingsFrom(null), { pc: true, ntfy: null });
  assert.deepEqual(
    attentionSettingsFrom({
      pc: false,
      ntfy: { server: "http://ntfy.sh", topic: TOPIC },
    }),
    { pc: false, ntfy: null },
  );
  assert.deepEqual(
    attentionSettingsFrom({
      ntfy: { server: "https://ntfy.sh", topic: TOPIC },
    }),
    { pc: true, ntfy: { server: "https://ntfy.sh", topic: TOPIC } },
  );
});
