import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  readFile,
  realpath,
  writeFile,
  readdir,
} from "node:fs/promises";
import type { Duplex } from "node:stream";
import { createServer, createConnection } from "node:net";
import { isAbsolute, join, relative, resolve, dirname } from "node:path";

export type Dispatch = (body: unknown) => Promise<unknown>;
export type Listen = (id: string, handle: Dispatch) => Promise<() => void>;
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("Dot の専用窓口を確認してください。");
}
function address(id: string) {
  check(process.platform === "win32" && uuid.test(id));
  return "\\\\.\\pipe\\openceo-dot-" + id;
}
export async function directory(folder: string) {
  check(
    isAbsolute(folder) &&
      !/^[/\\]{2}/u.test(folder) &&
      resolve(folder) === folder &&
      dirname(folder) !== folder &&
      !folder.slice(2).includes(":") &&
      !/[.\s](?:[/\\]|$)/u.test(folder),
  );
  if (process.platform === "win32") check(/^[a-z]:\\/iu.test(folder));
  const chain: string[] = [];
  for (let part = folder; dirname(part) !== part; part = dirname(part))
    chain.unshift(part);
  for (const path of chain) {
    const s = await lstat(path);
    check(s.isDirectory() && !s.isSymbolicLink());
  }
  check(relative(folder, await realpath(folder)) === "");
  const s = await lstat(folder, { bigint: true });
  return String(s.dev) + "-" + String(s.ino);
}
const file = "openceo-dot.local";
export function generationName(index: number) {
  return "openceo-dot." + String(index).padStart(8, "0") + ".local";
}
async function binding(folder: string, kind: "dot" | "duet") {
  const identity = await directory(folder);
  const entries = (await readdir(folder)).sort();
  const legacy = entries.length === 1 && entries[0] === file;
  check(
    legacy ||
      (entries.length > 0 &&
        entries.every((name, i) => name === generationName(i + 1))),
  );
  const path = join(folder, legacy ? file : generationName(entries.length));
  const info = await lstat(path, { bigint: true });
  check(info.isFile() && info.nlink === 1n && info.size < 256n);
  const [id, key, dir, marker] = (await readFile(path, "utf8")).split(" ");
  check(
    marker === (kind === "duet" ? "duet" : undefined) &&
      Boolean(id && key && uuid.test(id) && uuid.test(key) && identity === dir),
  );
  return { id: id!, key: key!, fingerprint: identity + "-" + String(info.ino) };
}
type RelayBinding = Awaited<ReturnType<typeof binding>>;
const pinOf = (b: RelayBinding) =>
  createHash("sha256")
    .update(JSON.stringify([b.id, b.key, b.fingerprint]))
    .digest("hex");

export async function bindDot(
  folder: string,
  handle: Dispatch,
  listen: Listen = pipe,
  generation = 0,
  kind: "dot" | "duet" = "dot",
) {
  const identity = await directory(folder);
  check((await readdir(folder)).length === Math.max(0, generation - 1));
  const id = randomUUID(),
    key = randomUUID();
  let ready = false;
  let fingerprint = "";
  const close = await listen(id, async (request) => {
    check(
      ready &&
        request !== null &&
        typeof request === "object" &&
        "key" in request &&
        request.key === key &&
        "body" in request,
    );
    const b = await binding(folder, kind);
    check(
      ready && b.id === id && b.key === key && b.fingerprint === fingerprint,
    );
    return handle(request.body);
  });
  try {
    check((await directory(folder)) === identity);
    await writeFile(
      join(folder, generation ? generationName(generation) : file),
      [id, key, identity, ...(kind === "duet" ? ["duet"] : [])].join(" "),
      {
        flag: "wx",
        mode: 0o600,
      },
    );
    const current = await binding(folder, kind);
    check(current.id === id && current.key === key);
    fingerprint = current.fingerprint;
    ready = true;
    const stop = () => {
      ready = false;
      close();
    };
    // Local launcher can compare the already-open Duet binding before running a
    // child. This opaque pin is not the pipe key and grants no permission.
    return kind === "duet"
      ? Object.assign(stop, { bindingPin: pinOf(current) })
      : stop;
  } catch (e) {
    close();
    throw e;
  }
}
function receive(socket: Duplex, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let remaining = limit;
    const timer = setTimeout(() => socket.destroy(), 5000);
    socket.once("close", () => {
      clearTimeout(timer);
      reject(new Error("closed"));
    });
    socket.on("error", reject);
    socket.on("data", (chunk: Buffer) => {
      remaining -= chunk.length;
      if (remaining < 0) socket.destroy();
      else {
        chunks.push(chunk);
        if (chunk.includes(10)) {
          socket.pause();
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (e) {
            reject(e);
          }
        }
      }
    });
  });
}
export function serveOne(socket: Duplex, handle: Dispatch) {
  void receive(socket, 100000)
    .then(handle)
    .then((reply) =>
      socket.end(JSON.stringify(reply) + "\n", () => socket.destroy()),
    )
    .catch(() => socket.destroy());
}
const pipe: Listen = async (id, handle) => {
  const path = address(id);
  const server = createServer((socket) => serveOne(socket, handle));
  server.maxConnections = 4;
  await new Promise<void>((resolve, reject) => {
    server.on("error", reject);
    server.listen(path, resolve);
  });
  server.unref();
  return () => server.close();
};
// Pin this one operator invocation to the Duet generation it opened. Re-reading
// the usual binding for each operation still enforces folder identity and kind.
export async function openDuetSession(
  folder: string,
  connect: (id: string) => Duplex = (id) => createConnection(address(id)),
  expectedBinding?: string,
) {
  const initial = pinOf(await binding(folder, "duet"));
  if (expectedBinding !== undefined) check(expectedBinding === initial);
  return async (body: unknown) => {
    const current = await binding(folder, "duet");
    check(pinOf(current) === initial);
    return sendBound(current, body, connect);
  };
}

export async function exchange(
  folder: string,
  body: unknown,
  connect: (id: string) => Duplex = (id) => createConnection(address(id)),
  kind: "dot" | "duet" = "dot",
) {
  return sendBound(await binding(folder, kind), body, connect);
}

async function sendBound(
  { id, key }: RelayBinding,
  body: unknown,
  connect: (id: string) => Duplex,
) {
  const socket = connect(id);
  const reply = receive(socket, 200000);
  socket.write(JSON.stringify({ key, body }) + "\n");
  try {
    return await reply;
  } finally {
    socket.destroy();
  }
}
