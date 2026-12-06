/**
 * What must not be in a public repository (ADR 0151): the name of somebody's
 * account on a PC, the name of a PC on a private network, an address on one,
 * or somebody's mail address.
 *
 * It looks at text, so it finds what is written, and nothing else: it cannot
 * tell that a screenshot shows a desktop, or that a name is a person's.
 */

/** Account names a path may show: placeholders, and what CI machines use. */
const PLACEHOLDER_USERS = new Set([
  "owner",
  "you",
  "me",
  "user",
  "username",
  "name",
  "example",
  "public",
  "default",
  "runneradmin",
  "runner",
  "x",
]);

/** Hosts on a private network that the documents use as examples. */
const EXAMPLE_HOSTS = new Set(["home-pc", "example", "peer", "phone"]);

/** Mail domains that are nobody's: reserved, or a tool's own. */
const MAIL_DOMAINS = [
  /(^|\.)example\.(com|org|net)$/u,
  /\.invalid$/u,
  /\.test$/u,
  /\.local$/u,
  /^users\.noreply\.github\.com$/u,
  /^anthropic\.com$/u,
  /^ntfy\.sh$/u,
];

/**
 * Addresses in 100.64.0.0/10 (carrier-grade NAT, which NetBird and Tailscale
 * hand out) that the tests and documents may name: the range's edges and
 * made-up peers. Any other is taken for a real device's.
 */
const EXAMPLE_PEERS =
  /^100\.(64\.0\.[0-9]+|63\.255\.255|127\.255\.25[45]|128\.0\.1|7[02]\.[0-9]+\.[0-9]+|80\.1\.2)$/u;

/**
 * @param {string} text
 * @returns {{ line: number, kind: string, found: string }[]}
 */
export function findPrivate(text) {
  const found = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    const add = (kind, what) =>
      found.push({ line: index + 1, kind, found: what });
    for (const match of line.matchAll(
      /[A-Za-z]:[\\/]{1,4}Users[\\/]{1,4}([A-Za-z0-9._-]+)/gu,
    )) {
      if (!PLACEHOLDER_USERS.has(match[1].toLowerCase()))
        add("account name in a path", match[0]);
    }
    for (const match of line.matchAll(
      /(?:^|[^A-Za-z0-9._-])\/(?:Users|home)\/([A-Za-z0-9._-]+)/gu,
    )) {
      if (!PLACEHOLDER_USERS.has(match[1].toLowerCase()))
        add("account name in a path", match[0].trim());
    }
    for (const match of line.matchAll(
      /\b([a-z0-9-]+)\.(?:netbird\.(?:cloud|selfhosted)|ts\.net)\b/giu,
    )) {
      if (!EXAMPLE_HOSTS.has(match[1].toLowerCase()))
        add("host on a private network", match[0]);
    }
    for (const match of line.matchAll(
      /(?<![0-9.])100\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}(?![0-9.])/gu,
    )) {
      if (!EXAMPLE_PEERS.test(match[0]))
        add("address on a private network", match[0]);
    }
    for (const match of line.matchAll(
      /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/gu,
    )) {
      const domain = match[1].toLowerCase();
      // `name@1.2.3` is a package at a version, not a mailbox.
      if (/^[0-9.]+$/u.test(domain) || /\.[0-9]+$/u.test(domain)) continue;
      if (!/\.[a-z]{2,}$/u.test(domain)) continue;
      if (!MAIL_DOMAINS.some((one) => one.test(domain)))
        add("mail address", match[0]);
    }
  });
  return found;
}
