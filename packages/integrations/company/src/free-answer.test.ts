import assert from "node:assert/strict";
import test from "node:test";

import {
  FREE_ANSWER_LIMIT,
  FREE_ANSWER_STYLE,
  freeAnswerHtml,
  freeAnswerScript,
  freeAnswerWords,
  parseAnswer,
  settledFreeLine,
} from "./free-answer.ts";

test("CO-223 words win over an option, with line breaks folded and a limit", () => {
  assert.deepEqual(parseAnswer({ text: "  A\r\n\r\n\r\nB  ", option: 1 }, 2), {
    kind: "words",
    text: "A\n\nB",
  });
  assert.deepEqual(parseAnswer({ text: "A\rB" }, 2), {
    kind: "words",
    text: "A\nB",
  });
  assert.deepEqual(parseAnswer({ text: " \t\n", option: 1 }, 2), {
    error: "答えを書いてください。",
  });
  const full = "字".repeat(FREE_ANSWER_LIMIT);
  assert.equal(FREE_ANSWER_LIMIT, 2000);
  assert.deepEqual(parseAnswer({ text: full }, 2), {
    kind: "words",
    text: full,
  });
  assert.deepEqual(parseAnswer({ text: `${full}字` }, 2), {
    error: "答えは2000字までです。",
  });
});

test("CO-223 an option is an index within the options, and nothing else", () => {
  for (const option of [0, 1])
    assert.deepEqual(parseAnswer({ option, text: null }, 2), {
      kind: "option",
      option,
    });
  const wrong: unknown[] = [
    null,
    2,
    "0",
    ...[-1, 2, 0.5, "0", null, Number.NaN].map((option) => ({ option })),
  ];
  for (const body of wrong)
    assert.deepEqual(parseAnswer(body, 2), {
      error: "選んだ答えが見つかりません。",
    });
});

test("CO-223 the field escapes its id, and the words say they are the owner's own", () => {
  const html = freeAnswerHtml("&<>\"'");
  assert.ok(html.includes('data-free-answer="&amp;&lt;&gt;&quot;&#39;"'));
  assert.ok(html.includes('data-free-text rows="3" maxlength="2000"'));
  assert.ok(html.includes('type="button"'));
  assert.ok(FREE_ANSWER_STYLE.includes("prefers-color-scheme:dark"));
  assert.equal(
    freeAnswerWords("どうする？", "次回"),
    "社長の答え（あなたの質問「どうする？」に、選択肢ではなく自分の言葉で）: 次回",
  );
  const long = "語".repeat(200);
  assert.equal(settledFreeLine(long), `自分の言葉で答えました: ${long}`);
  assert.equal(
    settledFreeLine(`${long}尾`),
    `自分の言葉で答えました: ${long}…`,
  );
});

interface Para {
  className: string;
  dataset: Record<string, string>;
  textContent: string;
}

/** The page's script, run against a page made of plain objects. */
function fake(value: string, result: boolean | "throw" | "refused") {
  let note: Para | undefined;
  let done: Para | undefined;
  let click: () => Promise<void> = () =>
    Promise.reject(new Error("missing listener"));
  const dataset: Record<string, string> = {};
  const field = { value, disabled: false };
  const alreadyDisabled = { disabled: true };
  const calls: { url: string; init: RequestInit }[] = [];
  const button = {
    dataset: { freeAnswer: "a/b" },
    disabled: false,
    closest: () => box,
    addEventListener(_: string, listener: () => Promise<void>) {
      click = listener;
    },
  };
  const box = {
    dataset,
    querySelector: (selector: string) =>
      selector === "[data-free-note]" ? note : field,
    querySelectorAll: (): { disabled: boolean }[] => [
      button,
      field,
      alreadyDisabled,
    ],
    append(p: Para) {
      note = p;
    },
    replaceChildren(p: Para) {
      done = p;
    },
  };
  const document = {
    querySelectorAll: () => [button],
    createElement(tag: string): Para {
      assert.equal(tag, "p");
      return { className: "", dataset: {}, textContent: "" };
    },
  };
  const fetch = (url: string, init: RequestInit) => {
    calls.push({ url, init });
    assert.equal(button.disabled && field.disabled, true);
    if (result === "throw") return Promise.reject(new Error("offline"));
    if (result === "refused")
      return Promise.resolve({
        ok: false,
        status: 409,
        json: () => Promise.resolve({ error: "もう決まっています。" }),
      });
    return Promise.resolve({ ok: result });
  };
  const script = freeAnswerScript("/q/");
  assert.ok(!script.includes("innerHTML"));
  // The page's script is a string; running it is the test.
  new Function("document", "fetch", script)(document, fetch);
  return {
    click: () => click(),
    calls,
    dataset,
    button,
    field,
    alreadyDisabled,
    note: () => note,
    done: () => done,
  };
}

test("CO-223 an empty field sends nothing and says so once", async () => {
  const page = fake("  ", true);
  await page.click();
  const note = page.note();
  assert.ok(note && "freeNote" in note.dataset);
  assert.equal(note.textContent, "答えを書いてください。");
  await page.click();
  assert.equal(page.note(), note);
  assert.equal(page.calls.length, 0);
});

test("CO-223 pressed twice it is sent once, and shown as text", async () => {
  const page = fake("  A<B  ", true);
  await Promise.all([page.click(), page.click()]);
  assert.deepEqual(page.calls, [
    {
      url: "/q/a%2Fb/answer",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"text":"A<B"}',
      },
    },
  ]);
  assert.equal(page.done()?.className, "done");
  assert.equal(page.done()?.textContent, "自分の言葉で答えました: A<B");
  assert.equal(page.dataset["sent"], "1");
});

for (const result of [false, "throw", "refused"] as const) {
  test(`CO-223 not sent (${String(result)}): the field comes back to be pressed again`, async () => {
    const page = fake("A", result);
    await page.click();
    assert.ok(!("sent" in page.dataset));
    assert.equal(page.button.disabled || page.field.disabled, false);
    assert.equal(page.alreadyDisabled.disabled, true);
    assert.equal(page.note()?.className, "note");
    assert.equal(
      page.note()?.textContent,
      result === "refused"
        ? "もう決まっています。"
        : "届きませんでした。電波を確かめて、もう一度押してください。",
    );
    assert.equal(page.done(), undefined);
  });
}

test("CO-223 the address of the answer cannot close the page's script", () => {
  assert.ok(!freeAnswerScript("</script><script>").includes("</script>"));
});
