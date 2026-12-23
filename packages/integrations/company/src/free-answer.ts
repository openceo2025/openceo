/**
 * An answer to a decision in the owner's own words (ADR 0209): what the page
 * shows under the buttons, the script that sends it, what is read from the
 * request, and how it is said to the employee.
 *
 * The buttons are the employee's guess at what the owner might answer. When
 * none of them fits (a condition, a third way, "not yet, and here is why"),
 * the owner writes instead of pressing. The words are the owner's own and
 * are said to the employee as written: nothing here fits them back onto an
 * option.
 */

export const FREE_ANSWER_LIMIT = 2000;

export type ParsedAnswer =
  | { readonly kind: "option"; readonly option: number }
  | { readonly kind: "words"; readonly text: string }
  | { readonly error: string };

/**
 * What a request to answer says: words where `text` is a string (they win
 * over an option sent with them), otherwise one of the options by index.
 */
export function parseAnswer(body: unknown, optionCount: number): ParsedAnswer {
  if (body !== null && typeof body === "object") {
    if ("text" in body && typeof body.text === "string") {
      const text = body.text
        .replace(/\r\n?/gu, "\n")
        .trim()
        .replace(/\n{3,}/gu, "\n\n");
      if (!text) return { error: "答えを書いてください。" };
      if (text.length > FREE_ANSWER_LIMIT)
        return { error: `答えは${String(FREE_ANSWER_LIMIT)}字までです。` };
      return { kind: "words", text };
    }
    if (
      "option" in body &&
      typeof body.option === "number" &&
      Number.isInteger(body.option) &&
      body.option >= 0 &&
      body.option < optionCount
    )
      return { kind: "option", option: body.option };
  }
  return { error: "選んだ答えが見つかりません。" };
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** The field and its button, under the options of one open decision. */
export function freeAnswerHtml(id: string): string {
  const safe = id.replace(/[&<>"']/gu, (one) => ESCAPES[one] ?? one);
  return (
    `<div class="free"><label for="free-${safe}">自分の言葉で答える（選択肢にない答えや、条件つきの答えを書けます）</label>` +
    `<textarea data-free-text rows="3" maxlength="${String(FREE_ANSWER_LIMIT)}" id="free-${safe}"></textarea>` +
    `<button type="button" data-free-answer="${safe}">この文章で答える</button></div>`
  );
}

/**
 * Statements for the page's own script: a press sends `{ text }` once. It
 * shares the `sent` mark of its `[data-answers]` box with the option
 * buttons, so one decision is answered one way. What the owner wrote is put
 * on the page as text, never as markup.
 */
export function freeAnswerScript(answerBase: string): string {
  const base = JSON.stringify(answerBase).replace(/</gu, "\\u003c");
  return `for (const button of document.querySelectorAll("[data-free-answer]")) {
  button.addEventListener("click", async () => {
    const box = button.closest("[data-answers]");
    const id = button.dataset.freeAnswer;
    if (!box || box.dataset.sent !== undefined || id === undefined) return;
    const text = (box.querySelector("[data-free-text]")?.value ?? "").trim();
    function note(message) {
      let p = box.querySelector("[data-free-note]");
      if (!p) {
        p = document.createElement("p");
        p.className = "note";
        p.dataset.freeNote = "";
        box.append(p);
      }
      p.textContent = message;
    }
    if (!text) {
      note("答えを書いてください。");
      return;
    }
    box.dataset.sent = "1";
    const controls = Array.from(box.querySelectorAll("button, textarea"));
    const disabled = controls.map((el) => el.disabled);
    controls.forEach((el) => {
      el.disabled = true;
    });
    let refused = "";
    try {
      const response = await fetch(${base} + encodeURIComponent(id) + "/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) {
        // Refused, with why (too long, already settled): said as it is.
        if (response.status >= 400 && response.status < 500) {
          const told = await response.json().catch(() => null);
          if (told && typeof told.error === "string") refused = told.error;
        }
        throw new Error("Answer rejected");
      }
      const p = document.createElement("p");
      p.className = "done";
      p.textContent = "自分の言葉で答えました: " + text;
      box.replaceChildren(p);
    } catch {
      delete box.dataset.sent;
      controls.forEach((el, i) => {
        el.disabled = disabled[i];
      });
      note(refused || "届きませんでした。電波を確かめて、もう一度押してください。");
    }
  });
}
`;
}

/** The owner's written answer, as the owner's words to the employee. */
export function freeAnswerWords(question: string, text: string): string {
  return `社長の答え（あなたの質問「${question}」に、選択肢ではなく自分の言葉で）: ${text}`;
}

/** What a settled decision's page shows of a written answer. */
export function settledFreeLine(text: string): string {
  const chars = Array.from(text);
  return `自分の言葉で答えました: ${chars.length > 200 ? `${chars.slice(0, 200).join("")}…` : text}`;
}

export const FREE_ANSWER_STYLE =
  ".free{margin-top:14px}.free label{font-size:13px;display:block;margin:0 0 4px}" +
  ".free textarea{display:block;width:100%;box-sizing:border-box;font:inherit;border-radius:10px;padding:10px;border:1px solid #0003;background:#fff;color:inherit;margin-bottom:8px}" +
  "@media (prefers-color-scheme:dark){.free textarea{background:#17171d;color:#ecebe6;border-color:#fff3}}";
