import type {
  CompanyClient,
  ConversationResponse,
} from "@openceo/integration-company/client";
type Panel = NonNullable<
  Extract<ConversationResponse, { panel: unknown }>["panel"]
>;
type Target = { employeeId: string; agency: string; room: string };
type Call = CompanyClient["nativeDesk"];
const unknown = "未確認";
const amount = (n: number | null | undefined) =>
  n === null || n === undefined ? unknown : "$" + (n / 100).toFixed(2);
function time(value: string | undefined) {
  return value
    ? new Date(value).toLocaleString("ja-JP", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : unknown;
}
export function cents(text: string) {
  const s = text.trim().replace(/^\$/u, "");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/u.test(s))
    throw new Error("金額は米ドルで小数点以下2桁まで入力してください。");
  const [whole = "", part = ""] = s.replaceAll(",", "").split(".");
  const n = Number(whole) * 100 + Number(part.padEnd(2, "0"));
  if (!Number.isSafeInteger(n)) throw new Error("金額を確認してください。");
  return n;
}
export function usage(text: string) {
  const m = /\$([\d,.]+)\s*\/\s*\$([\d,.]+)\s*USD\s*使用済み/u.exec(text);
  if (
    !m ||
    !text.includes("Claude Duet クレジット") ||
    text.length > 320 ||
    text.split("使用済み").length !== 2
  )
    throw new Error(
      "Claude Duet クレジットの使用済み欄だけを貼り付けてください。",
    );
  return {
    used: cents(m[1]!),
    limit: cents(m[2]!),
    reset: /(\d{1,2}:\d{2})にリセット/u.exec(text)?.[1],
  };
}
export function activityRows(text: string) {
  const lines = text.trim();
  if (!lines) return null;
  if (lines === "0") return [];
  const map: Record<string, string> = {
    稼働中: "running",
    実行中: "running",
    待機: "waiting",
    待機中: "waiting",
    完了: "completed",
    失敗: "failed",
    停止: "stopped",
  };
  return lines.split(/\r?\n/u).map((line) => {
    const [label = "", theme, model, id, ...extra] = line
      .split(/[|｜\t]/u)
      .map((x) => x.trim());
    const state = map[label] ?? label;
    if (
      !["running", "waiting", "completed", "failed", "stopped"].includes(
        state,
      ) ||
      extra.length
    )
      throw new Error(
        "1行に状態｜テーマ｜モデル｜依頼IDの順で入力してください。",
      );
    const known = (v: string | undefined) =>
      !v || v === "不明" || v === "未確認" ? null : v;
    return {
      state,
      theme: known(theme),
      model: known(model),
      requestId: known(id),
    };
  });
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}
function button(text: string, fn: () => void) {
  const b = el("button", text);
  b.type = "button";
  b.onclick = fn;
  return b;
}
function fold(title: string, open = false) {
  const d = el("details");
  d.open = open;
  d.append(el("summary", title));
  return d;
}
function link(text: string, url: string) {
  const a = el("a", text);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.referrerPolicy = "no-referrer";
  return a;
}
function input(
  parent: HTMLElement,
  label: string,
  placeholder = "",
  kind = "text",
) {
  const wrap = el("label", label),
    field = el("input");
  field.type = kind;
  field.placeholder = placeholder;
  field.autocomplete = "off";
  wrap.append(field);
  parent.append(wrap);
  return field;
}
function area(parent: HTMLElement, label: string, placeholder: string) {
  const wrap = el("label", label),
    field = el("textarea");
  field.rows = 3;
  field.placeholder = placeholder;
  field.spellcheck = false;
  wrap.append(field);
  parent.append(wrap);
  return field;
}
const states: Record<string, string> = {
  running: "稼働中",
  waiting: "待機中",
  completed: "完了",
  failed: "失敗",
  stopped: "停止",
  draft: "確認待ち・未送信",
  claimed: "送信権を確保・送信未確認",
  accepted: "本人が受理",
  answered: "回答あり",
  refused: "拒否・取消",
  expired: "期限切れ",
  unknown: "送信結果不明・再送禁止",
};
type Item = Panel["items"][number];
type WindowItem = Pick<Item, "state" | "visual" | "screenEligible"> & {
  error?: string;
};
// An older server can omit reset/day data. Missing never means zero or exempt.
type QuotaWindow = Omit<NonNullable<Panel["screen"]>, "usage"> & {
  usage: null | {
    at: string;
    used: number | null;
    remaining: number | null;
    limit: number | null;
    displayOnly?: boolean;
    resetsAt?: string;
    expiresAt?: string;
    day?:
      | "unknown"
      | "none"
      | "not-shown"
      | null
      | { remaining: number | null; resetsAt: string };
  };
};
function refusalLabel(error?: string) {
  switch (error) {
    case "Duet の専用24時間枠は残り0です。":
      return "受付拒否：24時間枠の残り0";
    case "Duet の専用週次枠は残り0です。":
      return "受付拒否：週次枠の残り0";
    case "Duet の特典期限が切れています。":
      return "受付拒否：特典期限切れ";
    case "Duet 本人内の専用枠の対象外です。":
      return "受付拒否：本人専用枠の対象外";
    default:
      return "";
  }
}
const guidePrompt: Record<NonNullable<Panel["duetGuide"]>["state"], string> = {
  unregistered: "先にこの席のDuet専用窓口を登録してください。",
  expired: "専用窓口の許可期限切れです。登録内容を確認してください。",
  paused: "専用窓口は停止中です。使う場合は先に再開してください。",
  disconnected:
    "専用窓口が開いていません。専用場所と窓口の復帰を確認してください。",
  "no-request": "この窓口で確認対象となる新しい依頼はありません。",
  reconcile: "照合が必要な依頼があります。再取得せず同じIDを確認してください。",
  "busy-work":
    "依頼別の確認・受け渡し・照合が終わってから、残額の表示を更新してください。",
  setup: "会社起動時のR10本体とWindowsのPython・Tkの準備を確認してください。",
  running: "このPCに確認画面が既に開いています。",
  ready:
    "小さな利用枠PNGと、別に公式画面で読み取った額を用意してください。画像や依頼本文をWebへ送りません。",
};
const guideResult: Record<
  NonNullable<NonNullable<Panel["duetGuide"]>["last"]>,
  string
> = {
  running: "このPCで依頼別の確認中です。Gmailへの送信ではありません。",
  "display-only": "専用枠の額を表示用に記録しました。依頼は変更していません。",
  "display-busy":
    "表示額は更新していません。依頼別の確認・受け渡し・照合の終了後に更新してください。",
  "held-no-gmail":
    "確認額を表示用に記録。Gmailの認可を使っていないので依頼は未取得です。",
  "held-daily": "表示用に記録。24時間枠を確認できず、依頼は保留です。",
  refused:
    "確認した依頼は受付できませんでした。履歴の該当IDで理由を確認してください。",
  cancelled: "確認を取り消しました。",
  unavailable:
    "確認画面を開けなかったか、ローカルでの読み取りを完了できませんでした。",
  changed:
    "窓口・依頼・確認時刻が変わりました。再送せず状況を更新してください。",
  mismatch: "画像と独立確認の金額が一致しないか読み取れませんでした。",
  incomplete: "公式表示・本人・日付・権限を確認できず、受け取りませんでした。",
};
export function guidePresentation(guide?: Panel["duetGuide"], display = false) {
  return guide
    ? {
        disabled: guide.state !== "ready",
        hint:
          display && guide.state === "ready"
            ? "依頼は不要です。公式の専用枠を別に確認し、同じ欄の新しい小さなPNGを選びます。"
            : (guidePrompt[guide.state] ??
              "窓口と依頼の状態を確認できません。"),
        outcome:
          display && guide.last === "running"
            ? "このPCで表示専用の確認中です。依頼は受け取りません。"
            : display && guide.last === "changed"
              ? "額が更新されたかは未確認です。窓口の状態と右欄の確認時刻を照合してください。"
              : display && guide.last === "incomplete"
                ? "登録先・公式表示・時刻を確認できず、額を更新しませんでした。"
                : guide.last
                  ? guideResult[guide.last]
                  : "",
      }
    : null;
}

function inFlight(job: WindowItem) {
  return (
    Boolean(job.visual) &&
    ["claimed", "unknown", "accepted"].includes(job.state)
  );
}
export function windowLabel(job: WindowItem, screen: QuotaWindow | null) {
  if (screen && job.state === "refused" && refusalLabel(job.error))
    return refusalLabel(job.error);
  if (inFlight(job)) {
    const what =
      job.visual === "created"
        ? "依頼下書き作成済み・返信照合待ち"
        : "下書き作成未確認・再発行禁止";
    return job.state === "unknown" ? what + "・結果不明・再送禁止" : what;
  }
  if (job.state === "answered") return "回答あり（未検証）";
  if (screen && job.state === "draft")
    return !screen.live
      ? "この依頼は未送信・窓口の状態を確認"
      : job.screenEligible
        ? "窓口の受付対象・受取待ち"
        : "この依頼は窓口の対象外・未送信";
  return states[job.state] ?? unknown;
}
export function screenStatus(
  screen: QuotaWindow | null,
  items: readonly WindowItem[],
  now = Date.now(),
) {
  const active = items.find(inFlight);
  const stopped = !screen
    ? "下書き窓口は未接続"
    : !(Date.parse(screen.expires) > now)
      ? "下書き窓口の許可期限切れ"
      : screen.paused
        ? "下書き窓口は停止中"
        : !screen.live
          ? "下書き窓口の復帰を確認してください"
          : "";
  if (active)
    return (
      (stopped ? stopped + "。" : "") +
      windowLabel(active, screen) +
      "。本人の着手は未確認。再送せず同じIDで照合してください。"
    );
  if (stopped) return stopped;
  if (items.some((j) => j.state === "draft" && j.screenEligible))
    return "受付対象あり。接続担当の本人・専用枠確認待ちです。まだ渡していません。";
  if (items.some((j) => j.state === "draft"))
    return "窓口の対象外の依頼があります。「依頼と返事」で該当する依頼を確認してください。";
  return "下書き窓口は待機中。接続担当の操作が必要です。";
}
export function windowSummary(
  screen: QuotaWindow,
  items: readonly WindowItem[],
  online: boolean,
  now = Date.now(),
) {
  const u = screen.usage,
    day = u?.day;
  const at = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
  const stamp = (s: string | null | undefined) =>
    Number.isFinite(at(s)) ? time(s!) : unknown;
  const monetary = (v: number | null | undefined) =>
    Number.isSafeInteger(v) && v! >= 0;
  const dailyKnown = typeof day === "object" && day !== null;
  const observationComplete =
    u !== null &&
    typeof u.displayOnly === "boolean" &&
    monetary(u.used) &&
    monetary(u.limit) &&
    monetary(u.remaining) &&
    u.remaining === u.limit! - u.used! &&
    (day === "none" ||
      (dailyKnown && monetary(day.remaining)) ||
      (u.displayOnly && (day === "unknown" || day === "not-shown")));
  const validUntil = Math.min(
    at(screen.expires),
    at(u?.resetsAt),
    at(u?.expiresAt),
    dailyKnown ? at(day.resetsAt) : Infinity,
  );
  const age = observationHeading(
    u?.at,
    online &&
      screen.live &&
      !screen.paused &&
      observationComplete &&
      now < validUntil,
    now,
  );
  const dayText =
    day === "not-shown"
      ? "24時間枠の表示なし"
      : day === "none"
        ? "24時間枠は適用なし"
        : dailyKnown
          ? "24時間枠　残り " +
            amount(day.remaining) +
            " ・24時間リセット " +
            stamp(day.resetsAt)
          : "24時間枠は未確認";
  const exhausted = [
    ...(u?.remaining === 0 ? ["週次枠は残り0"] : []),
    ...(dailyKnown && day.remaining === 0 ? ["24時間枠は残り0"] : []),
  ].join("、");
  let action = screenStatus(screen, items, now);
  if (u && exhausted) {
    const note =
      (u.displayOnly
        ? "表示専用の確認時点で"
        : age.current
          ? "依頼別の確認時点で"
          : "前回の確認では") +
      exhausted +
      "でした。";
    const suffix = u.displayOnly
      ? "この表示だけで依頼を拒否・受理することはありません。"
      : age.current
        ? "次の受付には依頼別の再確認が必要です。"
        : "現在の残額は更新して確認してください。";
    action =
      note +
      suffix +
      (items.some(inFlight) ||
      !screen.live ||
      screen.paused ||
      at(screen.expires) <= now
        ? " " + action
        : "");
  }
  return {
    ...age,
    delay: age.current ? Math.min(age.delay, validUntil - now) : 0,
    heading: u
      ? "接続担当の前回確認 " +
        stamp(u.at) +
        (u.displayOnly === true
          ? " ・表示専用"
          : u.displayOnly === false
            ? " ・依頼別"
            : " ・区分未確認") +
        (age.current ? " ・1分以内" : " ・更新が必要")
      : "接続担当の確認はまだありません",
    balance: u
      ? "週次枠　残り " +
        amount(u.remaining) +
        "　使用 " +
        amount(u.used) +
        " / " +
        amount(u.limit)
      : "",
    display: u
      ? dayText +
        " ・週次リセット " +
        stamp(u.resetsAt) +
        " ・特典期限 " +
        stamp(u.expiresAt)
      : "",
    action,
  };
}
export function futureCandidate(value: string | undefined, now = Date.now()) {
  if (!value || !(Date.parse(value) > now)) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
const instant = (value: string) => (value ? new Date(value).toISOString() : "");
function meter(used: number, limit: number) {
  const progress = el("progress");
  progress.max = Math.max(1, limit);
  progress.value = used;
  progress.setAttribute("aria-label", "専用枠の使用額");
  return progress;
}
export function observationHeading(
  at: string | undefined,
  fresh: boolean,
  now = Date.now(),
) {
  const age = now - Date.parse(at ?? "");
  const current = Boolean(fresh && age >= 0 && age < 60000);
  return {
    current,
    text: !Number.isFinite(age)
      ? "未確認・更新が必要"
      : current
        ? "確認 " + time(at)
        : "前回確認 " + time(at) + " ・更新が必要",
    delay: current ? 60000 - age : 0,
  };
}
export function deskFeedback(
  readError: Pick<HTMLElement, "textContent">,
  note: Pick<HTMLElement, "textContent">,
) {
  return {
    read(message = "") {
      readError.textContent = message;
    },
    action(message: string) {
      note.textContent = message;
    },
  };
}
export function mountConversationDesk(
  root: HTMLElement,
  target: Target,
  call: Call,
  update?: (
    items: (Item & { windowLabel?: string })[],
    screen?: boolean,
  ) => void,
) {
  const dot = target.agency === "chatgpt-dot";
  let stopped = false,
    busy = false,
    pending = false;
  const status = el("div", "本人の会話を確認中…"),
    readError = el("p"),
    note = el("p"),
    actions = el("div"),
    jobs = el("div"),
    guides = el("div");
  let ageTimer = 0,
    markOld = () => {};
  const feedback = deskFeedback(readError, note);
  readError.setAttribute("role", "alert");
  readError.className = "needs";
  note.setAttribute("role", "status");
  status.className = "native-status";
  jobs.className = "native-jobs";
  const refresh = button("更新", () => void run("view"));
  const form = fold("社長が確認内容を入力");
  const bar = el("div");
  bar.className = "native-bar";
  bar.append(refresh, form);
  const recovery = el("div");
  guides.hidden = dot;
  root.replaceChildren(
    readError,
    status,
    guides,
    note,
    recovery,
    bar,
    actions,
    jobs,
  );
  let epoch = 0,
    expires = 0,
    visibleId = "";
  function clearPacket() {
    epoch++;
    window.clearTimeout(expires);
    visibleId = "";
    const old = recovery.querySelector("textarea");
    if (old) old.value = "";
    recovery.replaceChildren();
  }
  function hidePacket() {
    if (document.hidden) clearPacket();
  }
  document.addEventListener("visibilitychange", hidePacket);
  window.addEventListener("pagehide", clearPacket);
  const recipient = dot ? "ChatGPT dot" : "Claude Duet";
  function confirmAction(label: string, message: string, act: () => void) {
    const d = fold(label);
    d.append(
      el("p", message),
      button(label + "（確定）", () => {
        d.open = false;
        act();
      }),
    );
    return d;
  }
  root.onkeydown = (e) => e.stopPropagation();
  const tell = (message: string) => {
    if (!stopped) feedback.action(message);
  };
  const safe = (fn: () => void) => () => {
    try {
      fn();
    } catch (e) {
      tell(e instanceof Error ? e.message : "入力を確認してください。");
    }
  };
  const native = area(
    form,
    dot ? "dot のサブエージェント" : "Duet の作業スレッド（任意）",
    "稼働中｜テーマ｜モデル｜依頼ID\n完了｜調査｜不明",
  );
  form.append(
    el(
      "small",
      "1件1行。モデルと依頼IDは分かるときだけ。空欄は未確認、確認済みの0件は 0。個人情報や秘密は貼らないでください。",
    ),
  );
  const pc = dot
    ? area(form, "接続PCのCodexタスク（別枠）", "稼働中｜テーマ｜モデル")
    : null;
  let suggest: ((p: Panel, reset: boolean) => void) | undefined;
  let credit: () => unknown = () => null;
  if (!dot) {
    form.append(
      link("Claudeの利用状況を開く", "https://claude.ai/settings/usage"),
    );
    const pasted = area(
      form,
      "専用枠の表示（任意）",
      "Claude Duet クレジット\n$12.34 / $500 USD 使用済み",
    );
    const helper = el("small");
    const used = input(form, "週の使用額（米ドル）", "0.00"),
      limit = input(form, "上限（米ドル）", "上限額");
    pasted.oninput = () => {
      used.value = "";
      limit.value = "";
      try {
        const c = usage(pasted.value);
        used.value = (c.used / 100).toFixed(2);
        limit.value = (c.limit / 100).toFixed(2);
        helper.textContent = c.reset
          ? "表示時刻 " + c.reset + " の日付も確認してください。"
          : "日時は下に入力してください。";
      } catch {
        helper.textContent =
          "専用の使用済み欄を確認するか、手入力してください。";
      }
    };
    form.append(helper);
    const reset = input(
        form,
        "次回の週次リセット（現地時刻）",
        "",
        "datetime-local",
      ),
      end = input(form, "特典終了（現地時刻）", "", "datetime-local");
    const day = el("select");
    for (const [k, v] of [
      ["", "24時間制限は未確認"],
      ["none", "制限なしと確認"],
      ["yes", "24時間制限あり"],
    ] as const) {
      const opt = el("option", v);
      opt.value = k;
      day.append(opt);
    }
    form.append(day);
    const daily = el("div");
    daily.hidden = true;
    const left = input(daily, "24時間枠の残り（米ドル）"),
      at = input(daily, "24時間枠のリセット", "", "datetime-local");
    form.append(daily);
    day.onchange = () => {
      daily.hidden = day.value !== "yes";
    };
    form.append(
      el(
        "small",
        "本人の概算は使えません。専用枠を使い切ると通常枠に移る可能性があり、実消費は保証できません。",
      ),
    );
    const yes = input(
      form,
      "今回の残額・週次リセット・終了・24時間制限を再確認済み。Duet本人内の対象作業のみ",
      "",
      "checkbox",
    );
    let seeded = false;
    suggest = (p, renew) => {
      if (seeded && !renew) return;
      seeded = true;
      if (renew) {
        pasted.value =
          used.value =
          limit.value =
          left.value =
          at.value =
          day.value =
          native.value =
            "";
        daily.hidden = true;
        yes.checked = false;
        helper.textContent = "";
      }
      const c = p.last?.dedicated;
      if (renew || !reset.value) reset.value = futureCandidate(c?.resetsAt);
      if (renew || !end.value) end.value = futureCandidate(c?.expiresAt);
    };
    form.addEventListener("input", (e) => {
      if (e.target !== yes) yes.checked = false;
    });
    credit = () => {
      if (!yes.checked)
        throw new Error("本人内の対象と専用枠を利用状況で確認してください。");
      return {
        source: "usage",
        nativeCodingOnly: true,
        used: cents(used.value),
        limit: cents(limit.value),
        resetsAt: instant(reset.value),
        expiresAt: instant(end.value),
        day:
          day.value === "yes"
            ? { remaining: cents(left.value), resetsAt: instant(at.value) }
            : day.value || null,
      };
    };
  }
  const observe = (zero = false) =>
    safe(() => {
      const body = {
        agents: zero ? [] : activityRows(native.value),
        pcTasks: pc ? activityRows(pc.value) : null,
        connected: true,
        confirmed: true,
        dedicated: credit(),
      };
      void run("observe", body);
    });
  form.append(
    button("本人の表示を確認して更新", observe()),
    button(
      "利用不可と記録",
      () => void run("observe", { connected: false, confirmed: true }),
    ),
  );
  if (dot) form.append(button("dot 稼働0件を確認", observe(true)));
  const url = el("div");
  const address = input(
    url,
    "普段のdotの会話URL（初回のみ）",
    "https://chatgpt.com/dots/…",
    "url",
  );
  url.append(
    button("会話を登録", () => void run("link", { url: address.value.trim() })),
  );
  url.hidden = true;
  actions.append(url);
  const relay = fold("接続PCのDot窓口を設定");
  const folder = input(relay, "専用の非共有フォルダ（開設時に空の絶対パス）");
  const open = confirmAction(
    "単発で1件だけ開く",
    "指定フォルダを読める担当がDotの下書き1件を取得し、観測・回答を取り次げます。非共有の場所か確認してください。",
    () => void run("relay", { confirmed: true, folder: folder.value.trim() }),
  );
  const continuous = confirmAction(
    "継続して受け付ける",
    "この席の下書きを、会社の今回の起動中に限り、同じフォルダを読める担当へ1件ずつ渡します。親Dotを自動で呼び出す機能はありません。専用の非共有フォルダを確認してください。",
    () =>
      void run("relay", {
        confirmed: true,
        continuous: true,
        folder: folder.value.trim(),
      }),
  );
  const automatic = confirmAction(
    "継続して受け付ける・次回も自動復帰",
    "Windows のローカルアプリデータ直下に本人だけの空フォルダを指定してください。会社に場所を記録し、起動時に権限・共有と席を再検査します。毎回、新しい親Dotの実測が必要です。",
    () =>
      void run("relay", {
        confirmed: true,
        continuous: true,
        automatic: true,
        folder: folder.value.trim(),
      }),
  );
  const restore = el("div");
  restore.append(
    button(
      "登録した場所を再検査して再開",
      () => void run("restore", { confirmed: true }),
    ),
  );
  const pause = confirmAction(
    "新規受付を停止",
    "受け取った依頼への回答・拒否は引き続き照合できます。",
    () => void run("pause", { confirmed: true }),
  );
  const resume = confirmAction(
    "受付を再開",
    "再度親Dotの確認が必要です。",
    () => void run("resume", { confirmed: true }),
  );
  const transfers = el("div");
  const close = confirmAction(
    "PC窓口を閉じる",
    "Dotの受け取りを停止し、自動復帰の登録も解除します。未解決の依頼は社長が同じIDで照合してください。",
    () => void run("disconnect", { confirmed: true }),
  );
  relay.append(
    el(
      "small",
      "受渡担当の判断・実装は禁止。親Dotが確認・判断します。閉じると再取得できません。未解決の回答は社長がIDを照合してください。",
    ),
    open,
    continuous,
    automatic,
    restore,
    pause,
    resume,
    close,
    transfers,
  );
  if (dot) actions.append(relay);
  const windowForm = fold("Duet 専用の下書き窓口");
  const enrollment = el("div");
  const location = input(
    enrollment,
    "この席専用の空の非共有フォルダ（絶対パス）",
  );
  const alias = input(enrollment, "接続先の別名（メールアドレス不可）");
  const windowExpiry = input(
    enrollment,
    "許可期限（現地時刻）",
    "",
    "datetime-local",
  );
  const wholeRoom = input(
    enrollment,
    "社長と登録時点の同室の在籍内部社員全員に、期限まで短い公開用実装・動作確認を許可（個別の社員名は空欄）",
    "",
    "checkbox",
  );
  const extraTerms = input(
    enrollment,
    "全員の許可に「二重クリック」「重複を除き」の表現も含める（任意）",
    "",
    "checkbox",
  );
  extraTerms.disabled = true;
  wholeRoom.onchange = () => {
    extraTerms.disabled = !wholeRoom.checked;
    if (!wholeRoom.checked) extraTerms.checked = false;
  };
  const sender = input(enrollment, "継続許可する同室の社員名（任意・1名）");
  enrollment.append(
    el(
      "small",
      "この社員の公開用実装・小規模確認のみ。例「公開用実装：整数を加算する関数を実装」「公開用動作確認：12+8」。自由文の転送や承認はできません。",
    ),
  );
  const permitted = area(
    enrollment,
    "公開可能な依頼文だけを1行1件で登録",
    "完全一致のみ。秘密・個人情報は禁止",
  );
  enrollment.append(
    confirmAction(
      "専用窓口を登録",
      "指定した担当が同じ会社のこの席で上記の依頼だけを受け取れます。再起動後も期限まで復帰します。送信は禁止です。",
      safe(
        () =>
          void run("duetOpen", {
            confirmed: true,
            folder: location.value.trim(),
            account: alias.value.trim(),
            expires: instant(windowExpiry.value),
            sender: sender.value.trim(),
            wholeRoom: wholeRoom.checked,
            extraTerms: wholeRoom.checked && extraTerms.checked,
            purpose: "public-code-check",
            requests: permitted.value
              .split(/\r?\n/u)
              .map((x) => x.trim())
              .filter(Boolean),
          }),
      ),
    ),
  );
  const freeze = confirmAction(
    "窓口を停止",
    "自動復帰も停止します。",
    () => void run("duetStop", { confirmed: true }),
  );
  const restart = confirmAction(
    "窓口を再開",
    "同じ場所と登録内容を再確認します。",
    () => void run("duetResume", { confirmed: true }),
  );
  const forget = confirmAction(
    "登録を解除",
    "未確定の依頼は再発行できません。専用ファイルは削除しません。",
    () => void run("duetRemove", { confirmed: true }),
  );
  windowForm.append(enrollment, freeze, restart, forget);
  const makeGuide = (label: string, action: string) => {
    const row = el("div"),
      launch = button(label, () => void run(action, { confirmed: true })),
      hint = el("small"),
      outcome = el("small");
    row.hidden = launch.disabled = true;
    outcome.setAttribute("role", "status");
    row.append(launch, hint, outcome);
    return { row, button: launch, hint, outcome, running: false };
  };
  const displayGuide = makeGuide("R10で残額の表示だけ更新", "duetDisplayGuide"),
    requestGuide = makeGuide("このPCでR10の確認画面を開く", "duetGuide");
  if (!dot) {
    actions.append(windowForm);
    guides.append(displayGuide.row, requestGuide.row);
  }
  function showGuideOutcome(
    controls: ReturnType<typeof makeGuide>,
    message: string,
  ) {
    if (controls.outcome.textContent !== message)
      controls.outcome.textContent = message;
  }
  function drawGuide(
    controls: ReturnType<typeof makeGuide>,
    projection: Panel["duetGuide"],
    display = false,
  ) {
    const description = guidePresentation(projection, display);
    controls.row.hidden = !description;
    controls.button.disabled = description?.disabled ?? true;
    controls.hint.textContent = description?.hint ?? "";
    controls.running = projection?.last === "running";
    showGuideOutcome(controls, description?.outcome ?? "");
  }

  let key = "";
  let replyAfterRefresh: Record<string, unknown> | undefined;
  function draw(p: Panel, renew = false) {
    suggest?.(p, renew);
    enrollment.hidden = Boolean(p.screen);
    freeze.hidden = !p.screen?.live;
    restart.hidden = !p.screen || p.screen.live;
    forget.hidden = !p.screen;
    if (p.screen) {
      location.value = "";
      alias.value = "";
      windowExpiry.value = "";
      permitted.value = "";
      sender.value = "";
      wholeRoom.checked = false;
      extraTerms.checked = false;
      extraTerms.disabled = true;
    }
    if (
      visibleId &&
      (!p.fresh ||
        p.relay ||
        !p.items.some((j) => j.id === visibleId && j.state === "claimed"))
    )
      clearPacket();
    const screen = dot ? null : p.screen;
    const handling = Boolean(screen || p.items.some(inFlight));
    update?.(
      p.items.map((j) =>
        !dot && (j.visual || (screen && j.state === "draft"))
          ? { ...j, windowLabel: windowLabel(j, screen) }
          : j,
      ),
      handling,
    );
    form.querySelector("summary")!.textContent = screen
      ? "手渡し専用・社長の確認を入力"
      : "社長が確認内容を入力";
    open.hidden =
      continuous.hidden =
      automatic.hidden =
      folder.disabled =
        Boolean(p.relay || p.automatic);
    form.hidden = Boolean(p.relay);
    restore.hidden = !p.automatic || p.relay;
    if (p.automatic) folder.value = "";
    pause.hidden = !p.continuous || p.paused;
    resume.hidden = !p.continuous || !p.paused;
    transfers.replaceChildren(
      ...(p.handoffs ?? []).map((x) =>
        el("p", (states[x.state] ?? unknown) + "　" + x.id),
      ),
    );
    close.hidden = !p.relay && !p.automatic;
    relay.querySelector("summary")!.textContent = p.relay
      ? "PC窓口・" +
        (p.continuous ? (p.paused ? "新規受付停止中" : "継続受付") : "単発") +
        "（停止・解除と履歴）"
      : p.automatic
        ? "PC窓口の再開・解除"
        : "接続PCのDot窓口を設定";
    const o = p.last,
      c = o?.dedicated;
    const checked = el("div"),
      title = el("strong");
    const count = el(
      "span",
      "予約 " +
        p.reserved +
        "件" +
        (dot
          ? "　PC Codex " + (p.pc === null ? unknown : p.pc + "件") + "（別枠）"
          : ""),
    );
    const why = el("p");
    const balance = el("div");
    const showAge = (fresh: boolean) => {
      window.clearTimeout(ageTimer);
      if (screen) {
        const summary = windowSummary(screen, p.items, fresh);
        checked.className = summary.current ? "native-age" : "native-age needs";
        checked.textContent = summary.heading;
        balance.textContent =
          summary.balance +
          (summary.display
            ? " ・" + summary.display + "。受付には依頼別の確認が必要です。"
            : "");
        why.textContent = summary.action;
        if (summary.current)
          ageTimer = window.setTimeout(() => showAge(false), summary.delay);
        return;
      }
      const age = observationHeading(o?.at, fresh && Boolean(o?.connected));
      checked.className = age.current ? "native-age" : "native-age needs";
      checked.textContent = age.text;
      title.textContent =
        (dot ? "dot" : "Duet") +
        (age.current || !o ? " 稼働 " : " 前回の稼働 ") +
        (p.active ?? unknown) +
        (dot ? " / 5" : p.active === null ? "" : "件");
      why.textContent =
        p.reason ||
        (age.current
          ? p.relay
            ? "窓口で受付可能・受取時に再確認"
            : "受付可能・コピー時に再確認"
          : "受付前に再確認してください。");
      why.className = p.reason || !age.current ? "needs" : "ready";
      if (age.current)
        ageTimer = window.setTimeout(() => showAge(false), age.delay);
    };
    markOld = () => showAge(false);
    showAge(screen ? true : p.fresh);
    const details = fold(
      screen ? "手渡し専用・社長の確認と稼働内訳" : "稼働内訳と確認先",
      status.querySelector("details")?.open,
    );
    const manual = screen ? details : status;
    if (screen) {
      status.replaceChildren(checked, balance);
      const sample = screen.usage;
      if (
        sample &&
        sample.used !== null &&
        sample.limit !== null &&
        sample.limit > 0
      )
        status.append(meter(sample.used, sample.limit));
      status.append(
        why,
        el(
          "small",
          "許可期限 " +
            time(screen.expires) +
            " ・窓口の登録だけでは自動配達されません。",
        ),
      );
      details.append(
        el(
          "p",
          "社長の手動確認　" +
            observationHeading(o?.at, p.fresh).text +
            " ・稼働 " +
            (p.active ?? unknown),
        ),
      );
      if (p.reason) details.append(el("p", "手渡しについて　" + p.reason));
    } else status.replaceChildren(checked, title, count);
    if (!dot) {
      drawGuide(displayGuide, p.duetDisplayGuide, true);
      drawGuide(requestGuide, p.duetGuide);
    }
    if (!dot && (!screen || c)) {
      manual.append(
        el(
          "div",
          "専用枠　残り " +
            amount(c?.remaining) +
            "　使用 " +
            amount(c?.used) +
            " / " +
            amount(c?.limit),
        ),
      );
      if (c && c.used !== null && c.limit !== null)
        manual.append(meter(c.used, c.limit));
      details.append(
        el(
          "p",
          "次の週次リセット " +
            time(c?.resetsAt) +
            "　特典終了 " +
            time(c?.expiresAt),
        ),
        el(
          "p",
          "24時間制限 " +
            (c?.day === "none"
              ? "なし"
              : c?.day
                ? "残 " +
                  amount(c.day.remaining) +
                  "　解除 " +
                  time(c.day.resetsAt)
                : unknown),
        ),
        link("専用枠の確認", "https://claude.ai/settings/usage"),
      );
    }
    for (const [label, rows] of [
      [dot ? "dot 本人" : "Duet 本人", o?.agents],
      ...(dot ? [["PC Codex", o?.pcTasks] as const] : []),
    ] as const) {
      const running = rows?.filter((r) => r.state === "running");
      const first = running?.[0];
      if (first)
        manual.append(
          el(
            "p",
            label +
              "　" +
              (first.theme ?? "テーマ不明") +
              "（" +
              (first.model ?? "モデル不明") +
              "）" +
              (running && running.length > 1
                ? " ほか" + (running.length - 1) + "件"
                : ""),
          ),
        );
      details.append(el("b", label));
      if (rows)
        details.append(
          el(
            "p",
            ["waiting", "running", "completed"]
              .map(
                (s, i) =>
                  ["準備中", "稼働中", "完了"][i] +
                  " " +
                  rows.filter((r) => r.state === s).length +
                  "件",
              )
              .join("　"),
          ),
        );
      if (!rows?.length) details.append(el("p", rows ? "0件" : unknown));
      for (const row of rows ?? [])
        details.append(
          el(
            "p",
            [
              states[row.state],
              row.theme ?? unknown,
              row.model ?? "モデル不明",
            ].join("　"),
          ),
        );
    }
    if (o) manual.append(el("small", o.source));
    if (!screen) status.append(why);
    if (!dot && !screen && p.items.some(inFlight))
      status.append(el("p", screenStatus(null, p.items)));
    if (p.automatic)
      status.append(
        el(
          "p",
          p.restoreStopped ||
            (p.paused ? "次回の復帰も一時停止" : "自動復帰を登録済み"),
        ),
      );
    if (p.relay)
      status.append(
        el(
          "p",
          (p.paused ? "新規停止中" : p.continuous ? "継続窓口" : "単発窓口") +
            "　" +
            (p.observed
              ? "親Dot申告 " + time(p.observed)
              : "開設済み・親Dot未確認") +
            "　" +
            (p.handoffs.length
              ? "直近 " + states[p.handoffs.at(-1)!.state]
              : "受け渡しなし"),
        ),
      );
    status.append(details);
    if (p.url) status.append(link("本人の会話を開く", p.url));
    if (p.url && dot && p.relay && p.continuous && !p.paused)
      status.append(
        el(
          "small",
          "未送信の依頼を急ぐときは、本人の会話で「OpenCEOの受付を今確認して」と頼んでください。",
        ),
      );
    url.hidden = !dot || Boolean(p.url) || Boolean(p.relay);
    const next = JSON.stringify([
      p.reason,
      p.items,
      p.url,
      p.relay,
      screen?.live,
    ]);
    if (key === next) return;
    key = next;
    const previous = new Map(
      Array.from(
        jobs.querySelectorAll<HTMLDetailsElement>(":scope > details"),
      ).map((d) => [
        d.id,
        { open: d.open, text: d.querySelector("textarea")?.value },
      ]),
    );
    jobs.replaceChildren(el("b", "依頼と返事 " + p.items.length + "件"));
    for (const job of p.items) {
      const id = job.id,
        d = fold(
          windowLabel(job, screen) + "　" + job.body.slice(0, 24),
          previous.get(id)?.open,
        );
      d.id = id;
      if (screen && job.state === "refused" && refusalLabel(job.error)) {
        const marker = el("small", "　依頼ID " + id);
        marker.style.overflowWrap = "anywhere";
        d.querySelector("summary")?.append(marker);
      }
      d.append(el("small", time(job.at) + "　" + id), el("p", job.body));
      if (inFlight(job))
        d.append(
          el(
            "p",
            "本人の着手は未確認。再送せず接続担当が同じIDの原本と返信を照合してください。",
          ),
        );
      else if (job.error) d.append(el("p", job.error));
      if (job.answer) d.append(el("p", "本人の回答（未検証）\n" + job.answer));
      if (job.state === "draft") {
        d.append(el("small", "期限 " + time(job.deadline)));
        if (!p.relay) {
          const destination = screen ? fold("手渡しに切り替える場合のみ") : d;
          if (screen) {
            d.append(destination);
            destination.append(
              el(
                "p",
                p.reason || "窓口で未受取の間だけ手渡しに切り替えられます。",
              ),
            );
          }
          const review = input(
            destination,
            recipient +
              " 宛の上記本文とIDを確認しました。送信は自分で行います。",
            "",
            "checkbox",
          );
          const copy = button("依頼文をコピー", () => {
            if (!review.checked || p.reason || !d.isConnected || busy) return;
            review.checked = false;
            copy.disabled = true;
            void run("copy", { id, reviewed: true });
          });
          review.disabled = Boolean(p.reason);
          copy.disabled = true;
          review.onchange = () => {
            copy.disabled = !review.checked || Boolean(p.reason);
          };
          destination.append(copy);
        }
        d.append(
          confirmAction(
            "下書きを取り消す",
            recipient + " 宛 " + id + " を取り消し、依頼元に伝えます。",
            () => void run("cancel", { id }),
          ),
        );
      } else if (
        !p.relay &&
        !job.visual &&
        ["claimed", "unknown", "accepted"].includes(job.state)
      ) {
        const answer = area(
          d,
          "ID付きの返信を貼り付け",
          "OpenCEO から始まる先頭行も含めてください",
        );
        answer.value = previous.get(id)?.text ?? "";
        answer.onpaste = (e) => {
          const text = e.clipboardData?.getData("text/plain");
          if (text) {
            e.preventDefault();
            answer.value = text;
            void run("reply", { id, text });
          }
        };
        d.append(
          button(
            "回答を返す",
            () => void run("reply", { id, text: answer.value }),
          ),
        );
        if (job.state !== "accepted")
          d.append(
            confirmAction(
              "未送信を確認して取消",
              recipient +
                " 宛 " +
                id +
                " を送っていない場合のみ確定してください。送信が不明なら取り消さないでください。",
              () => void run("unsent", { id, confirmed: true }),
            ),
          );
      }
      jobs.append(d);
    }
  }
  function release() {
    busy = false;
  }
  async function run(action: string, values: Record<string, unknown> = {}) {
    if (stopped) return;
    const guide =
      action === "duetGuide"
        ? requestGuide
        : action === "duetDisplayGuide"
          ? displayGuide
          : null;
    if (busy) {
      if (action === "reply" && !replyAfterRefresh) replyAfterRefresh = values;
      else if (action === "view") pending = true;
      else if (guide)
        showGuideOutcome(guide, "更新中です。終わってから操作してください。");
      else tell("更新中です。終わってから操作してください。");
      return;
    }
    if (action !== "view" && action !== "duetDisplayGuide") clearPacket();
    const revision = epoch;
    busy = true;
    refresh.disabled = true;
    try {
      const r = await call({ ...target, action, ...values });
      if (stopped) return;
      if ("panel" in r && r.panel) {
        draw(r.panel, action === "observe");
        feedback.read();
        // R10 is a live projection, not a sticky action note. A later read
        // replaces it without clearing copy or delivery warnings.
        if (action !== "view" && !guide)
          tell(
            action === "reply"
              ? "本人の返信を記録しました。"
              : "更新しました。",
          );
        if (action === "observe") form.open = false;
      } else if (guide) {
        showGuideOutcome(
          guide,
          "確認画面の結果は未確認です。右欄を更新して確かめてください。",
        );
      }
      if ("copy" in r && r.copy) {
        pending = true;
        const valid = () =>
          revision === epoch &&
          !stopped &&
          !document.hidden &&
          r.id === values["id"] &&
          r.agency === target.agency &&
          Date.now() < r.validUntil;
        if (!valid()) {
          tell("状況が変わりました。再送せずIDを照合してください。");
          return;
        }
        try {
          await Promise.race([
            navigator.clipboard.writeText(r.copy),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject(new Error("clipboard")), 1800),
            ),
          ]);
          if (!stopped)
            tell(
              "コピーしました。本人の会話に貼り付けて送信してください。送信は未確認です。",
            );
        } catch {
          if (!valid()) {
            tell("コピーを確認できません。再送せずIDを照合してください。");
            return;
          }
          visibleId = r.id;
          const field = area(
            recovery,
            recipient + " 宛　" + r.id + "　送信未確認",
            "",
          );
          field.readOnly = true;
          field.value = r.copy;
          recovery.append(
            button("全文を選択", () => {
              field.focus();
              field.select();
            }),
            button("文面を閉じる", clearPacket),
          );
          expires = window.setTimeout(
            clearPacket,
            Math.max(0, r.validUntil - Date.now()),
          );
          tell(
            "自動コピーできません。全文を選択して Ctrl+C でコピーしてください。席・タブの移動や確認期限で消えます。再発行はできません。",
          );
          field.focus();
          field.select();
          note.scrollIntoView({ block: "nearest" });
        }
      }
    } catch (e) {
      if (stopped) return;
      const message = e instanceof Error ? e.message : "更新できません。";
      if (action !== "view") {
        if (guide) showGuideOutcome(guide, message);
        else
          tell(
            message +
              (action === "copy"
                ? " 送信権の確保は未確認です。再送せずIDを照合してください。"
                : ""),
          );
        pending = true;
      } else {
        feedback.read(message);
        for (const controls of [displayGuide, requestGuide]) {
          controls.button.disabled = true;
          if (controls.running)
            showGuideOutcome(controls, "確認画面の現在の状態は未確認です。");
        }
        markOld();
        if (e instanceof Error && e.name === "ConversationOffline") return;
        for (const controls of [displayGuide, requestGuide])
          drawGuide(controls, null);
        clearPacket();
        update?.([]);
        status.textContent = "再確認が必要です";
        jobs.replaceChildren();
        key = "";
        url.hidden = true;
      }
    } finally {
      release();
      refresh.disabled = false;
      if (replyAfterRefresh) {
        const args = replyAfterRefresh;
        replyAfterRefresh = undefined;
        void run("reply", args);
      } else if (pending) {
        pending = false;
        void run("view");
      }
    }
  }
  void run("view");
  const timer = window.setInterval(() => {
    if (document.visibilityState === "visible" && !busy) void run("view");
  }, 10000);
  return () => {
    stopped = true;
    window.clearTimeout(ageTimer);
    clearPacket();
    document.removeEventListener("visibilitychange", hidePacket);
    window.removeEventListener("pagehide", clearPacket);
    window.clearInterval(timer);
    root.replaceChildren();
    root.onkeydown = null;
  };
}
