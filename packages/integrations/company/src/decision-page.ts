/**
 * The page a decision is answered on (ADR 0171): which project, what it is
 * about and why now, each answer with what it sets off, which one the
 * employee would choose, and the pictures it takes to decide. One page for
 * one employee's open decisions on one project, read on a phone.
 *
 * OpenCEO writes it from the decision's record: nothing an employee wrote is
 * markup, and the only script is OpenCEO's own, for the buttons. A press
 * answers the decision itself, once; the page shows what was chosen from
 * then on. Under the buttons the owner may write the answer in their own
 * words instead (ADR 0209).
 */

import {
  FREE_ANSWER_STYLE,
  freeAnswerHtml,
  freeAnswerScript,
  settledFreeLine,
} from "./free-answer.ts";

export interface PageDecision {
  readonly id: string;
  readonly question: string;
  readonly options: readonly string[];
  readonly defaultOption: number;
  /** In the owner's time zone. */
  readonly askedClock: string;
  readonly deadlineClock: string;
  readonly background: string;
  readonly effects: readonly string[];
  readonly recommend: number | null;
  readonly recommendWhy: string;
  readonly images: number;
  readonly noImage: string;
  readonly outward: boolean;
  /** It waits for the answer past its deadline (ADR 0175). */
  readonly waits: boolean;
  readonly status: "open" | "answered" | "defaulted" | "withdrawn";
  readonly answer: number | null;
  /** What the owner wrote instead of pressing (ADR 0209); null when not. */
  readonly answerText: string | null;
  /** Why the secretary passed it; "" when no secretary looked. */
  readonly passedWhy: string;
}

const escape = (text: string): string =>
  text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");

/** Text as written, with its line breaks kept. */
const lines = (text: string): string => escape(text).replace(/\r?\n/gu, "<br>");

const STYLE = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;font:16px/1.7 system-ui,-apple-system,"Hiragino Sans","Yu Gothic UI",sans-serif;background:#f4f1ea;color:#22222a}
main{max-width:720px;margin:0 auto;padding:14px 14px 48px}
h1{font-size:19px;line-height:1.4;margin:10px 0 2px}
.who{font-size:13px;opacity:.7;margin:0 0 14px}
section{background:#fff;border-radius:14px;padding:16px;margin:0 0 16px;box-shadow:0 1px 3px #0002}
h2{font-size:18px;line-height:1.5;margin:0 0 10px}
h3{font-size:13px;letter-spacing:.04em;opacity:.65;margin:16px 0 4px}
p{margin:0 0 8px}
.tag{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:#e9e2d0;margin:0 6px 6px 0}
.tag.out{background:#ffd9cf;color:#7a1d08}
.pics{display:grid;gap:10px;margin:6px 0}
.pics img{width:100%;height:auto;border-radius:10px;border:1px solid #0002;display:block}
.option{border:1px solid #0002;border-radius:12px;padding:10px 12px;margin:10px 0}
.option.best{border-color:#c98a00;background:#fff8e6}
.option small{display:block;opacity:.8;font-size:14px;margin:4px 0 8px}
button{display:block;width:100%;min-height:50px;font:inherit;font-weight:700;border:0;border-radius:10px;background:#2c2c3a;color:#fff;padding:10px 12px;cursor:pointer}
.option.best button{background:#b87400}
button[disabled]{opacity:.45;cursor:default}
.mark{font-size:12px;font-weight:700;color:#8a5a00}
.done{font-weight:700;padding:12px;border-radius:10px;background:#e3f2e1;color:#14501b}
.note{font-size:13px;opacity:.75}
${FREE_ANSWER_STYLE}
@media (prefers-color-scheme:dark){body{background:#17171d;color:#ecebe6}section{background:#23232c}.tag{background:#3a3a46}.option{border-color:#fff3}.option.best{background:#3a2f12;border-color:#c98a00}.done{background:#1d3a20;color:#bfe8c2}button{background:#ecebe6;color:#17171d}.option.best button{background:#e0a020;color:#17171d}}
`;

function settledLine(one: PageDecision): string {
  const chosen = one.answer === null ? "" : (one.options[one.answer] ?? "");
  if (one.status === "answered")
    return one.answerText === null
      ? `「${chosen}」で決めました。`
      : settledFreeLine(one.answerText);
  if (one.status === "defaulted")
    return `期限までに答えがなかったので、既定の「${chosen}」で進んでいます。`;
  return "この判断は取り下げられました。答える必要はありません。";
}

function block(one: PageDecision): string {
  const pictures =
    one.images > 0
      ? `<h3>画面の絵</h3><div class="pics">${Array.from(
          { length: one.images },
          (_, index) =>
            `<img src="image/${encodeURIComponent(one.id)}/${String(index)}" alt="判断に要る絵 ${String(index + 1)}" loading="lazy">`,
        ).join("")}</div>`
      : one.noImage
        ? `<p class="note">絵なし: ${escape(one.noImage)}</p>`
        : "";
  const answers =
    one.status === "open"
      ? one.options
          .map((label, index) => {
            const best = one.recommend === index;
            return `<div class="option${best ? " best" : ""}">${
              best
                ? `<span class="mark">おすすめ${one.recommendWhy ? `: ${escape(one.recommendWhy)}` : ""}</span>`
                : ""
            }<small>${escape(one.effects[index] ?? "")}${
              one.defaultOption === index && !one.waits
                ? "（答えがなければ、これで進みます）"
                : ""
            }</small><button type="button" data-openceo-decision="${escape(one.id)}" data-openceo-option="${String(index)}">${escape(label)}</button></div>`;
          })
          .join("") + freeAnswerHtml(one.id)
      : `<p class="done">${escape(settledLine(one))}</p>`;
  return `<section data-decision="${escape(one.id)}">
<div>${one.outward ? `<span class="tag out">公開・送信・支払いなどに関わる判断</span>` : ""}${one.passedWhy ? `<span class="tag">秘書が通した理由: ${escape(one.passedWhy)}</span>` : ""}</div>
<h2>${escape(one.question)}</h2>
<h3>何の話か・なぜいま決めるか</h3>
<p>${lines(one.background || "（背景は書かれていません）")}</p>
${pictures}
<h3>答え（押すと、その場で決まります）</h3>
<div data-answers>${answers}</div>
<p class="note">${escape(one.askedClock)} に出た問い・期限 ${escape(one.deadlineClock)}${one.waits && one.status === "open" ? "（過ぎても、答えがあるまで止めて待ちます）" : ""}</p>
</section>`;
}

/**
 * The whole page. `answerBase` is where a press is sent: the decision's id
 * and `/answer` are added to it.
 */
export function decisionPageHtml(input: {
  readonly name: string;
  readonly project: string;
  readonly decisions: readonly PageDecision[];
  readonly nonce: string;
  readonly answerBase: string;
  readonly base: string;
}): string {
  const open = input.decisions.filter((one) => one.status === "open").length;
  const script = `<script nonce="${input.nonce}">(() => {
  const base = ${JSON.stringify(input.answerBase)};
  for (const button of document.querySelectorAll("[data-openceo-decision]")) {
    button.addEventListener("click", async () => {
      const id = button.getAttribute("data-openceo-decision") || "";
      const option = Number(button.getAttribute("data-openceo-option"));
      const box = button.closest("[data-answers]");
      if (!box || box.dataset.sent) return;
      box.dataset.sent = "1";
      const all = box.querySelectorAll("button, textarea");
      for (const one of all) one.disabled = true;
      const label = button.textContent || "";
      try {
        const answer = await fetch(base + encodeURIComponent(id) + "/answer", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ option }),
        });
        if (!answer.ok) throw new Error(String(answer.status));
        const done = document.createElement("p");
        done.className = "done";
        done.textContent = "「" + label + "」で決めました。";
        box.replaceChildren(done);
      } catch {
        delete box.dataset.sent;
        for (const one of all) one.disabled = false;
        const failed = document.createElement("p");
        failed.className = "note";
        failed.textContent = "送れませんでした。電波を確かめて、もう一度押してください。";
        box.append(failed);
      }
    });
  }
  ${freeAnswerScript(input.answerBase).trimEnd().replace(/\n/gu, "\n  ")}
})();</script>`;
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<base href="${escape(input.base)}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(`判断: ${input.project}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<div style="position:sticky;top:0;z-index:10;display:flex;gap:8px;align-items:center;padding:8px 12px;background:#1b1b24;color:#fff;font-size:14px"><a href="/" style="color:#ffd27a;text-decoration:none">← OpenCEO に戻る</a><span style="opacity:.75">判断</span></div>
<main>
<h1>${escape(input.project)}</h1>
<p class="who">${escape(input.name)}から・${open > 0 ? `決めてほしいこと ${String(open)} 件` : "決めてほしいことは、もうありません"}</p>
${input.decisions.map(block).join("\n")}
</main>
${script}
</body>
</html>
`;
}
