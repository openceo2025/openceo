import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { join } from "node:path";

import { readJson, writeJson } from "./store.ts";

/**
 * The owner's phones (CO-002, ADR 0057).
 *
 * The PC running OpenCEO is the owner's; a phone becomes the owner's when the
 * owner pairs it from that PC. Pairing shows a short number on the PC for a
 * few minutes. The phone sends it back once and is given a token, kept as an
 * HttpOnly cookie. Only a digest of each token is written down, so the file
 * cannot be used to sign in. The owner can see the paired phones and take any
 * of them back from the PC.
 *
 * The number is single-use, expires, and stops working after a few wrong
 * guesses, so somebody else on the Wi-Fi cannot try their way in.
 */

/** How long a pairing number shown on the PC works. */
export const PAIRING_MINUTES = 5;
/** Wrong numbers allowed before the shown number stops working. */
export const PAIRING_ATTEMPTS = 5;
/** The cookie a paired phone carries. */
export const DEVICE_COOKIE = "openceo_device";
/** How long a paired phone stays paired without being used again: a year. */
export const DEVICE_SECONDS = 365 * 24 * 60 * 60;

export interface DeviceView {
  readonly id: string;
  readonly label: string;
  readonly pairedAt: string;
}

export interface Pairing {
  readonly code: string;
  readonly expiresAt: string;
}

interface DeviceRecord extends DeviceView {
  /** sha256 of the token, hex. */
  readonly digest: string;
}

interface Pending {
  readonly code: string;
  readonly expires: number;
  attempts: number;
}

export type PairResult =
  | { readonly ok: true; readonly token: string; readonly device: DeviceView }
  | { readonly ok: false; readonly reason: "none" | "expired" | "wrong" };

export class DeviceRegistry {
  private readonly file: string;
  private readonly now: () => Date;
  private pending: Pending | null = null;
  private cache: DeviceRecord[] | null = null;

  constructor(dataDir: string, now: () => Date = () => new Date()) {
    this.file = join(dataDir, "devices.json");
    this.now = now;
  }

  /** A new pairing number, replacing any shown before. */
  startPairing(): Pairing {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expires = this.now().getTime() + PAIRING_MINUTES * 60_000;
    this.pending = { code, expires, attempts: 0 };
    return { code, expiresAt: new Date(expires).toISOString() };
  }

  /** Pairs the phone that sent the number shown on the PC. */
  async pair(code: unknown, label: unknown): Promise<PairResult> {
    const pending = this.pending;
    if (pending === null) return { ok: false, reason: "none" };
    if (this.now().getTime() > pending.expires) {
      this.pending = null;
      return { ok: false, reason: "expired" };
    }
    const given = typeof code === "string" ? code.replace(/\s/gu, "") : "";
    if (given !== pending.code) {
      pending.attempts += 1;
      if (pending.attempts >= PAIRING_ATTEMPTS) this.pending = null;
      return { ok: false, reason: "wrong" };
    }
    this.pending = null;
    const token = randomBytes(32).toString("base64url");
    const device: DeviceRecord = {
      id: randomUUID(),
      label: deviceLabel(label),
      pairedAt: this.now().toISOString(),
      digest: digestOf(token),
    };
    await this.save([...(await this.load()), device]);
    return { ok: true, token, device: viewOf(device) };
  }

  /** The paired phone a token belongs to, or null. */
  async deviceOf(token: string | null): Promise<DeviceView | null> {
    if (!token || token.length > 200) return null;
    const digest = digestOf(token);
    const found = (await this.load()).find((one) => one.digest === digest);
    return found ? viewOf(found) : null;
  }

  async list(): Promise<DeviceView[]> {
    return (await this.load()).map(viewOf);
  }

  /** Takes a phone back. True when there was one to take. */
  async revoke(id: unknown): Promise<boolean> {
    const devices = await this.load();
    const kept = devices.filter((one) => one.id !== id);
    if (kept.length === devices.length) return false;
    await this.save(kept);
    return true;
  }

  private async load(): Promise<DeviceRecord[]> {
    if (this.cache) return this.cache;
    const stored = await readJson<{ devices?: unknown }>(this.file);
    const devices = Array.isArray(stored?.devices) ? stored.devices : [];
    this.cache = devices.filter(isDeviceRecord);
    return this.cache;
  }

  private async save(devices: DeviceRecord[]): Promise<void> {
    await writeJson(this.file, { devices });
    this.cache = devices;
  }
}

function digestOf(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function viewOf(device: DeviceRecord): DeviceView {
  return { id: device.id, label: device.label, pairedAt: device.pairedAt };
}

/** A short name for a phone, from what its browser says it is. */
export function deviceLabel(userAgent: unknown): string {
  const agent = typeof userAgent === "string" ? userAgent : "";
  if (/iPhone/u.test(agent)) return "iPhone";
  if (/iPad/u.test(agent)) return "iPad";
  if (/Android/u.test(agent)) return "Android";
  if (/Macintosh/u.test(agent)) return "Mac";
  if (/Windows/u.test(agent)) return "Windows";
  return "端末";
}

function isDeviceRecord(value: unknown): value is DeviceRecord {
  if (!value || typeof value !== "object") return false;
  const one = value as Record<string, unknown>;
  return (
    typeof one["id"] === "string" &&
    typeof one["label"] === "string" &&
    typeof one["pairedAt"] === "string" &&
    typeof one["digest"] === "string" &&
    /^[0-9a-f]{64}$/u.test(one["digest"])
  );
}
