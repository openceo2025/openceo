import {
  digest,
  duetUrl,
  usageUrl,
  safeText,
  subjects,
  type Binding,
  type Draft,
  type Receipt,
  type DuetDraftPort,
} from "./duet-drafts.ts";
import type { FixedRelay } from "./dot-private.ts";

export interface Grant {
  account: string;
  expires: string;
  approved: string[];
  sender: string | null;
  members: string[] | null;
  extraTerms?: true;
  fixed: FixedRelay;
}
type Row = Record<string, unknown>;
function row(x: unknown): Row {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error("input");
  return x as Row;
}
function shape(x: Row, keys: string) {
  const names = keys.split(" ");
  return (
    Object.keys(x).length === names.length &&
    names.every((k) => Object.hasOwn(x, k))
  );
}
const utc = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === (s.includes(".") ? s : s.replace("Z", ".000Z"));
const amount = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
// Match the longest known token at each position. Never backtrack over prose.
const vocabulary =
  "整数 文字列 配列 日付 数値 リスト テーブル ボタン フォーム カウンター タイマー 入力欄 表示欄 小数 分数 二進数 十進数 行列 単語 行 列 空白 改行 重複 要素 合計 平均 最大値 最小値 中央値 件数 昇順 降順 並べ替え ソート 反転 削除 検索 抽出 計算 変換 加算 減算 乗算 除算 四則演算 丸め 検査 整形 表示 集計 比較 連結 分割 置換 正規化 判定 検証 切替 初期化 フィルター ページ送り 絞り込み 関数 画面 部品 サンプル 単体テスト テスト 例 を と の で に する し して から まで 、".split(
    " ",
  );
const prose =
  "空 なら 返す 返し 返してください は 場合 その他 それ以外 それぞれ 各 が へ や だけ のみ も または また かつ では ば なければ ない とき ごと つ ずつ 以上 以下 未満 より 大きい 小さい 等しい 含む 含まない 除く 付き 付けて 追加 作成 実装 修正 対応 してください すること できる よう 動作確認 動作 確認 必須 仕様 要件 入力 出力 戻り値 引数 真 偽 正 負 数 偶数 奇数 ゼロ 桁 空欄 大文字 小文字 英数字 文字 半角 全角 前後 前 後 先頭 末尾 順番 区切り カンマ 時間 秒 分 時 年 月 日 形式 エラー 例外 境界値 正常系 異常系 型 安全 不正 無効 有効 結果 維持 保持 変更 元 新しい クリック 選択 一覧 できない 防ぐ 取り除く 整数値 小数点 切り捨て 四捨五入 オブジェクト キー 値 ラベル 余白 横幅 上限 下限 長さ テキスト テストケース ユニットテスト 関数化 純粋 非同期 null undefined true false NaN JSON CSV UI 。 : ,".split(
    " ",
  );
const strictWords = vocabulary.sort((a, b) => b.length - a.length);
const ordinary = [...vocabulary, ...prose].sort((a, b) => b.length - a.length);
const extended = [...ordinary, "二重クリック", "重複を除き"].sort(
  (a, b) => b.length - a.length,
);
export function publicTask(
  text: string,
  requirements = false,
  extraTerms = false,
) {
  if (text.length > 180 || /[\r\n]/u.test(text)) return false;
  const value = text.normalize("NFKC");
  if (/^公開用動作確認: ?\d{1,3} ?[+*/-] ?\d{1,3}$/u.test(value)) return true;
  const match =
    /^公開用(実装|動作確認): ?(?:(?:TypeScript|JavaScript|Python|Rust|Go)で)?(.+)$/u.exec(
      value,
    );
  if (!match?.[2] || (!requirements && match[1] !== "実装")) return false;
  let body = match[2];
  if (match[1] === "実装") {
    if (!/実装(?:して|してください)?。?$/u.test(body)) return false;
    body = body.replace(/実装(?:して|してください)?。?$/u, "");
  }
  const words = requirements ? (extraTerms ? extended : ordinary) : strictWords;
  let count = 0;
  for (let i = 0; i < body.length;) {
    const word = words.find((x) => body.startsWith(x, i));
    if (word) i += word.length;
    else if (
      requirements &&
      "01".includes(body.charAt(i)) &&
      !/[01]/u.test(body.charAt(i + 1))
    )
      i++;
    else return false;
    if (++count > (requirements ? 90 : 36)) return false;
  }
  return count >= 2;
}
function permitted(text: string) {
  return (
    safeText(text) &&
    !/(?:[a-z]:[\\/]|\\\\|(?:^|[\s「])(?:~|\.{1,2})?\/[a-z0-9_.-]+\/)/iu.test(
      text.normalize("NFKC"),
    ) &&
    !/(?:承認|権限|パスワード|送信|転送|投稿|公開して|課金|支払|発信|認証|別室|メール|氏名|顧客|担当者|社内|住所|アカウント|連絡先|秘密|API|Claude Code|Cowork|ignore previous|approval|permission|publish|send|forward|git push)/iu.test(
      text.normalize("NFKC"),
    )
  );
}
export function permission(
  args: Row,
  now: number,
  sender: string | null,
  members: string[] | null,
) {
  const { account, expires, requests } = args;
  if (
    typeof account !== "string" ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(account) ||
    !utc(expires) ||
    Date.parse(expires) <= now ||
    !Array.isArray(requests) ||
    (!sender && !members && requests.length < 1) ||
    requests.length > 30 ||
    !requests.every(
      (s: unknown) =>
        typeof s === "string" &&
        s.trim() === s &&
        s.length > 0 &&
        s.length <= 1000 &&
        permitted(s),
    )
  )
    throw Error("permission");
  return {
    account,
    expires,
    sender,
    members,
    ...(members && args["extraTerms"] === true
      ? { extraTerms: true as const }
      : {}),
    approved: requests.map((s: string) => digest(s)),
  };
}
export function validGrant(g: Grant) {
  return (
    Boolean(g) &&
    typeof g.account === "string" &&
    /^[a-zA-Z0-9_-]{1,64}$/u.test(g.account) &&
    utc(g.expires) &&
    Array.isArray(g.approved) &&
    (g.sender === null || typeof g.sender === "string") &&
    (g.members === null ||
      (Array.isArray(g.members) &&
        g.members.every((id) => typeof id === "string"))) &&
    (g.approved.length > 0 || Boolean(g.sender) || Boolean(g.members)) &&
    g.approved.every(
      (x) => typeof x === "string" && /^[a-f0-9]{64}$/u.test(x),
    ) &&
    (g.extraTerms === undefined ||
      (g.extraTerms === true && Array.isArray(g.members))) &&
    Boolean(g.fixed) &&
    typeof g.fixed.paused === "boolean"
  );
}
export function windowScope(b: Binding, g: Omit<Grant, "fixed">) {
  return (
    "duet-screen/" +
    digest(
      b.employeeId,
      b.room,
      b.destination,
      b.account,
      b.url,
      g.expires,
      g.approved,
      g.sender,
      g.members,
      ...(g.extraTerms ? ["public-terms-2"] : []),
    )
  );
}
// ADR 0201. This shape deliberately cannot be used as a claim observation.
export interface DisplayUsage {
  displayOnly: true;
  at: string;
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string;
  expiresAt: string;
  day:
    "unknown" | "none" | "not-shown" | { remaining: number; resetsAt: string };
}
export function displayUsage(value: unknown, now: number): DisplayUsage | null {
  const p = row(value);
  const { source, at, used, limit, resetsAt, expiresAt, expanded, day } = p;
  if (
    !shape(p, "source at used limit resetsAt expiresAt expanded day") ||
    (source !== usageUrl &&
      source !== "https://claude.ai/new#settings/usage") ||
    !utc(at) ||
    Date.parse(at) > now ||
    now - Date.parse(at) >= 60000 ||
    !amount(used) ||
    !amount(limit) ||
    used > limit ||
    !utc(resetsAt) ||
    Date.parse(resetsAt) <= now ||
    !utc(expiresAt) ||
    Date.parse(expiresAt) <= now ||
    typeof expanded !== "boolean" ||
    (!expanded && day !== "unknown")
  )
    return null;
  const base = {
    displayOnly: true as const,
    at,
    used,
    limit,
    remaining: limit - used,
    resetsAt,
    expiresAt,
  };
  if (day === "not-shown" || day === "unknown" || day === "none")
    return { ...base, day };
  const daily = row(day),
    remaining = daily["remaining"],
    reset = daily["resetsAt"];
  if (
    !shape(daily, "remaining resetsAt") ||
    !amount(remaining) ||
    !utc(reset) ||
    Date.parse(reset) <= now
  )
    return null;
  return { ...base, day: { remaining, resetsAt: reset } };
}
type Usage = ReturnType<DuetDraftPort["usage"]>;
function observation(value: unknown, account: string, now: number): Usage {
  const p = row(value);
  if (
    !shape(p, "source at duet used limit resetsAt expiresAt day") ||
    p["source"] !== usageUrl ||
    p["duet"] !== duetUrl ||
    !utc(p["at"]) ||
    Date.parse(p["at"]) > now ||
    now - Date.parse(p["at"]) >= 60000 ||
    !amount(p["used"]) ||
    !amount(p["limit"]) ||
    !utc(p["resetsAt"]) ||
    !utc(p["expiresAt"])
  )
    return null;
  const day = p["day"] === "none" ? null : row(p["day"]);
  if (
    day &&
    (!shape(day, "remaining resetsAt") ||
      !amount(day["remaining"]) ||
      !utc(day["resetsAt"]))
  )
    return null;
  return {
    account,
    source: usageUrl,
    at: p["at"],
    dedicated: {
      nativeCodingOnly: true,
      used: p["used"],
      limit: p["limit"],
      remaining: Math.max(0, p["limit"] - p["used"]),
      resetsAt: p["resetsAt"],
      expiresAt: p["expiresAt"],
      day: day
        ? {
            remaining: day["remaining"] as number,
            resetsAt: day["resetsAt"] as string,
          }
        : "none",
    },
  };
}
function visible(x: unknown, subject: string) {
  const d = row(x);
  if (
    !shape(d, "subject text state count to cc bcc attachments") ||
    d["subject"] !== subject ||
    d["state"] !== "draft" ||
    d["count"] !== 1 ||
    typeof d["text"] !== "string" ||
    ![d["to"], d["cc"], d["bcc"], d["attachments"]].every(
      (v) => Array.isArray(v) && !v.length,
    )
  )
    throw Error("draft");
  return d["text"];
}
// Screen observations are operator reports, never API identifiers or author proofs.
export function checkScreens(
  value: unknown,
  id: string,
  r: Receipt,
  reply: boolean,
) {
  const evidence = row(value),
    names = subjects(id, r.nonce);
  if (
    !shape(evidence, reply ? "request reply conversation" : "request") ||
    digest(visible(evidence["request"], names.request)) !== r.hash
  )
    throw Error("original");
  if (!reply) return "";
  const text = visible(evidence["reply"], names.reply),
    c = row(evidence["conversation"]);
  if (
    !shape(c, "url subject text") ||
    c["url"] !== duetUrl ||
    c["subject"] !== names.reply ||
    c["text"] !== text ||
    !safeText(text.split("\n").slice(1).join("\n"))
  )
    throw Error("reply");
  return text;
}
export const gmailApiAccount = (s: string) =>
  /^gmailv1_[A-Za-z0-9_-]{43}$/u.test(s);

type GmailIds = { draftId: string; messageId: string };
export function gmailIds(value: unknown): GmailIds | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const x = row(value);
  if (
    !shape(x, "draftId messageId") ||
    typeof x["draftId"] !== "string" ||
    typeof x["messageId"] !== "string" ||
    ![x["draftId"], x["messageId"]].every((v) =>
      /^[A-Za-z0-9_-]{1,256}$/u.test(v),
    )
  )
    return null;
  return { draftId: x["draftId"], messageId: x["messageId"] };
}
export function postKind(r: Receipt) {
  // Only already verified pre-migration records with both IDs are recoverable.
  return (
    r.gmailPost ??
    (r.visual === "created" &&
    gmailIds({ draftId: r.draftId, messageId: r.messageId })
      ? "legacy-confirmed"
      : "unrecorded")
  );
}
export function originalMatches(r: Receipt, value: unknown): boolean {
  const pair = gmailIds(value),
    k = postKind(r);
  if (!pair || !["known", "no-response", "legacy-confirmed"].includes(k))
    return false;
  if (r.draftId === undefined && r.messageId === undefined)
    return k === "no-response" && r.visual === "reserved";
  return r.draftId === pair.draftId && r.messageId === pair.messageId;
}

// The same narrow screens contract verifies the original content and independent
// confirmation. API observations additionally pin the two real Google IDs.
export function apiEvidence(
  value: unknown,
  id: string,
  r: Receipt,
  reply: boolean,
) {
  const p = row(value);
  if (!shape(p, reply ? "originalIds replyIds screens" : "originalIds screens"))
    throw Error("proof");
  const original = row(p["originalIds"]);
  if (!originalMatches(r, original)) throw Error("original");
  if (reply) {
    const other = row(p["replyIds"]);
    if (
      r.visual !== "created" ||
      !r.draftId ||
      !r.messageId ||
      !gmailIds(other) ||
      other["draftId"] === original["draftId"] ||
      other["messageId"] === original["messageId"]
    )
      throw Error("separate");
  }
  const text = checkScreens(p["screens"], id, r, reply);
  return {
    text,
    draftId: String(original["draftId"]),
    messageId: String(original["messageId"]),
  };
}
export class ScreenWindow {
  private sample: Usage = null;
  private id = "";
  close = () => {};
  readonly binding: Binding;
  readonly grant: Grant;
  readonly clock: () => Date;
  constructor(binding: Binding, grant: Grant, clock: () => Date) {
    this.binding = binding;
    this.grant = grant;
    this.clock = clock;
  }
  authorized(b: Binding) {
    return (
      b === this.binding &&
      !this.grant.fixed.paused &&
      Date.parse(this.grant.expires) > this.clock().getTime()
    );
  }
  mayExport(text: string, from?: string) {
    return (
      permitted(text) &&
      (this.grant.approved.includes(digest(text)) ||
        (Boolean(from) && from === this.grant.sender && publicTask(text)) ||
        (this.grant.members !== null &&
          (from === undefined || this.grant.members.includes(from)) &&
          publicTask(text, true, this.grant.extraTerms === true)))
    );
  }
  observe(id: string, p: unknown) {
    this.clear();
    this.sample = observation(p, this.binding.account, this.clock().getTime());
    this.id = id;
    return this.sample !== null;
  }
  usage() {
    return this.sample;
  }
  ready(id: string) {
    return this.id === id && this.sample !== null;
  }
  clear() {
    this.sample = null;
    this.id = "";
  }
  packet: { draft: Draft; validUntil: number } | undefined;
  create(draft: Draft, until: number) {
    this.packet = {
      draft,
      validUntil: Math.min(until, Date.parse(this.grant.expires)),
    };
  }
}

export function duetCommand(args: string[], stdin: string) {
  const [account, action, id, ...extra] = args;
  if (
    extra.length ||
    !account ||
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(account) ||
    !action ||
    ![
      "peek",
      "usage",
      "observe",
      "take",
      "created",
      "reply",
      "apiPeek",
      "apiTake",
      "apiPostReceipt",
      "apiPostUnknown",
      "apiMatchOriginal",
      "apiCreated",
      "apiReply",
    ].includes(action) ||
    (action === "peek" || action === "apiPeek" || action === "usage"
      ? id !== undefined
      : !id || !/^[a-f0-9-]{36}$/u.test(id))
  )
    throw Error("command");
  const data = [
    "usage",
    "observe",
    "created",
    "reply",
    "apiPostReceipt",
    "apiPostUnknown",
    "apiMatchOriginal",
    "apiCreated",
    "apiReply",
  ].includes(action);
  if (data !== Boolean(stdin.trim()) || stdin.length > 90000)
    throw Error("payload");
  return {
    protocol: "duet-screen-v1",
    action,
    account,
    ...(id ? { id } : {}),
    ...(data ? { payload: JSON.parse(stdin) } : {}),
  };
}
