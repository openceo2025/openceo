/** ADR 0180. Receipt is a fact about a file, never about who wrote it. */
export interface OutsideRequest {
  readonly id: string;
  readonly employeeId: string;
  readonly room: string;
  readonly deadline: string;
  readonly state: "placing" | "placed" | "answered" | "expired" | "failed";
  readonly endedAt?: string;
  readonly recorded?: boolean;
}

export function placing(
  id: string,
  employeeId: string,
  room: string,
  now: Date,
): OutsideRequest {
  return {
    id,
    employeeId,
    room,
    state: "placing",
    deadline: new Date(now.getTime() + 86400000).toISOString(),
  };
}

export function settleOutside(
  request: OutsideRequest,
  now: Date,
  answered: boolean,
): OutsideRequest {
  if (request.state !== "placed") return request;
  const endedAt = now.toISOString();
  if (endedAt >= request.deadline)
    return { ...request, state: "expired", endedAt };
  return answered ? { ...request, state: "answered", endedAt } : request;
}

export function requestsFrom(raw: unknown): OutsideRequest[] {
  if (raw === null) return [];
  if (
    !Array.isArray(raw) ||
    !raw.every((one: unknown): one is OutsideRequest => {
      if (!one || typeof one !== "object") return false;
      const r = one as Record<string, unknown>;
      return (
        typeof r["id"] === "string" &&
        /^[a-f0-9-]{36}$/u.test(r["id"]) &&
        typeof r["employeeId"] === "string" &&
        typeof r["room"] === "string" &&
        typeof r["deadline"] === "string" &&
        Number.isFinite(Date.parse(r["deadline"])) &&
        typeof r["state"] === "string" &&
        ["placing", "placed", "answered", "expired", "failed"].includes(
          r["state"],
        ) &&
        (r["endedAt"] === undefined || typeof r["endedAt"] === "string") &&
        (r["recorded"] === undefined || typeof r["recorded"] === "boolean")
      );
    })
  )
    throw new Error("受け箱の記録を読み取れません。");
  return raw;
}

export function sensitive(text: string): boolean {
  const words = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return /(?:password|passwd|passphrase|api[ _-]?(?:key|キー)|秘密情報|個人情報|暗証|クレジットカード|auth[ _-]?key|private[ _-]?key|credential|access[ _-]?key|secret|token|authorization|cookie|パスワード|秘密鍵|認証情報|トークン|機密|社外秘|暗証番号|connection[ _-]?string|bearer\s+|-----BEGIN .*PRIVATE KEY|(?:sk|rk|pk|xox[baprs]|gh[pousr]|github_pat)[-_][\w-]{6,}|(?:AKIA|ASIA|AIza)[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.|:\/\/[^/\s]+:[^/\s]+@|[a-z0-9+/_-]{40,}={0,2})/iu.test(
    words,
  );
}
