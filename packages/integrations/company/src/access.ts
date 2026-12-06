/**
 * Where a request comes from, as both the HTTPS front and the company's
 * routes read it (ADR 0057). Pure.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The header the phone's HTTPS front puts on every request it passes on.
 *
 * The web server listens on this machine only, so a request without it came
 * from this machine. The front replaces whatever a client sent under this
 * name, so nobody on the Wi-Fi can leave it off by sending their own.
 */
export const FRONT_HEADER = "x-openceo-front";

/**
 * Where a host name points: this machine, a private address on the Wi-Fi or
 * on the owner's private tunnel (NetBird, ADR 0099), or anywhere else.
 *
 * Only addresses are accepted for the Wi-Fi, never names, so a page on some
 * other site cannot point a name of its own at this machine and ask it things
 * as if it were this site.
 */
export function placeOf(hostname: string): "pc" | "lan" | null {
  if (LOOPBACK_HOSTS.has(hostname)) return "pc";
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(hostname);
  if (v4) {
    const parts = v4.slice(1).map(Number);
    if (parts.some((part) => part > 255)) return null;
    const [a, b] = parts as [number, number];
    if (a === 10) return "lan";
    if (a === 172 && b >= 16 && b <= 31) return "lan";
    if (a === 192 && b === 168) return "lan";
    // The shared address space (100.64.0.0/10), where NetBird and Tailscale
    // give each of the owner's devices an address. The internet never routes
    // it; only a device on the owner's tunnel reaches this machine there.
    if (inTunnelRange(a, b)) return "lan";
    return null;
  }
  // Unique local (fc00::/7) and link-local (fe80::/10) IPv6 addresses.
  if (
    /^\[(?:f[cd][0-9a-f]{0,2}|fe[89ab][0-9a-f]?):[0-9a-f:]*\]$/iu.test(hostname)
  ) {
    return "lan";
  }
  return null;
}

function inTunnelRange(a: number, b: number): boolean {
  return a === 100 && b >= 64 && b <= 127;
}

/**
 * Whether an address is on the owner's tunnel (NetBird) rather than the home
 * network: the child's room stays in the house (ADR 0091, ADR 0099).
 */
export function onTunnel(hostname: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/u.exec(hostname);
  return v4 !== null && inTunnelRange(Number(v4[1]), Number(v4[2]));
}

/**
 * Names of adapters a phone cannot reach: the virtual switches Hyper-V, WSL,
 * Docker and virtual machines make, and tunnels other than the owner's.
 */
const VIRTUAL =
  /vethernet|hyper-v|wsl|vmware|virtualbox|vboxnet|docker|^br-|^veth|virbr|zerotier|loopback/iu;
/** Names of adapters a phone on the same Wi-Fi usually reaches. */
const PHYSICAL = /wi-?fi|wlan|wireless|^en\d|^eth|ethernet|イーサネット/iu;

/**
 * The private IPv4 addresses a phone may open OpenCEO at, best first: the
 * owner's tunnel (NetBird's `wt0`), which the phone reaches at home and away
 * alike (ADR 0099); a Wi-Fi or wired adapter; then anything else that is not
 * plainly virtual. Only when every adapter looks virtual are those offered,
 * rather than nothing.
 */
export function phoneAddresses(
  interfaces: Readonly<
    Record<
      string,
      | readonly {
          readonly family: string | number;
          readonly address: string;
          readonly internal: boolean;
        }[]
      | undefined
    >
  >,
): string[] {
  const found: { address: string; rank: number }[] = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const one of list ?? []) {
      const v4 = one.family === "IPv4" || one.family === 4;
      if (!v4 || one.internal || placeOf(one.address) !== "lan") continue;
      found.push({ address: one.address, rank: rankOf(name, one.address) });
    }
  }
  const real = found.filter((one) => one.rank < 3);
  return (real.length > 0 ? real : found)
    .sort((a, b) => a.rank - b.rank)
    .map((one) => one.address);
}

/** 0 the owner's tunnel, 1 Wi-Fi or wired, 2 anything else, 3 virtual. */
function rankOf(name: string, address: string): number {
  const [a, b] = address.split(".").map(Number) as [number, number];
  // A wired or Wi-Fi adapter given a shared address is the provider's, not
  // a tunnel: it ranks as the adapter it is.
  if (inTunnelRange(a, b) && !PHYSICAL.test(name)) return 0;
  if (VIRTUAL.test(name)) return 3;
  return PHYSICAL.test(name) ? 1 : 2;
}
