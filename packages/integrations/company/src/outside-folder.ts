import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  writeFile,
} from "node:fs/promises";
import {
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";

const limit = 64 * 1024;
function inside(parent: string, file: string) {
  const diff = relative(parent, file);
  return !isAbsolute(diff) && diff !== ".." && !diff.startsWith(".." + sep);
}
async function statIfPresent(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
function check(ok: boolean): asserts ok {
  if (!ok) throw new Error("専用の受け箱を確認してください。");
}

async function directory(path: string) {
  const info = await lstat(path);
  check(
    info.isDirectory() &&
      !info.isSymbolicLink() &&
      relative(path, await realpath(path)) === "",
  );
}

export class OutsideFolder {
  private readonly observed = new Map<string, string>();
  // Tests use an isolated tree inside the checkout as the filesystem root.
  private readonly boundary: string | undefined;
  constructor(boundary?: string) {
    this.boundary = boundary;
  }
  async validate(path: string, excluded: readonly string[]) {
    check(
      isAbsolute(path) &&
        !/^[/\\]{2}/u.test(path) &&
        !path.includes("\n") &&
        !path.includes("\r"),
    );
    const root = resolve(path);
    check(
      root !== parse(root).root &&
        (!this.boundary || inside(this.boundary, root)),
    );
    await directory(root);
    for (const other of excluded) {
      const target = await realpath(other).catch(() => resolve(other));
      check(!inside(root, target) && !inside(target, root));
    }
    for (let dir = root; dir !== this.boundary; dir = dirname(dir)) {
      check(!(await statIfPresent(join(dir, ".git"))));
      if (dir === dirname(dir)) break;
    }
    return root;
  }
  async prepare(path: string, excluded: readonly string[]) {
    const root = await this.validate(path, excluded);
    check(
      (await readdir(root)).every(
        (name) => name === "inbox" || name === "outbox",
      ),
    );
    for (const name of ["inbox", "outbox"]) {
      const box = join(root, name);
      if (!(await statIfPresent(box))) await mkdir(box);
      await directory(box);
      check((await readdir(box)).length === 0);
    }
    return root;
  }
  private async file(root: string, box: "inbox" | "outbox", id: string) {
    check(/^[0-9a-f-]{36}$/u.test(id));
    await directory(root);
    await directory(join(root, box));
    return join(root, box, id + ".md");
  }
  async place(root: string, id: string, text: string) {
    const file = await this.file(root, "inbox", id);
    const temp = file + "." + randomUUID() + ".tmp";
    check(
      !(await statIfPresent(file)) &&
        !(await statIfPresent(await this.file(root, "outbox", id))),
    );
    await writeFile(temp, text, { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  }
  async placed(root: string, id: string) {
    const info = await statIfPresent(await this.file(root, "inbox", id));
    return info?.isFile() === true && info.nlink === 1;
  }
  forget(id: string) {
    this.observed.delete(id);
  }
  async answer(root: string, id: string): Promise<string | null> {
    const previous = this.observed.get(id);
    this.forget(id);
    const path = await this.file(root, "outbox", id);
    const info = await statIfPresent(path);
    if (!info?.isFile() || info.nlink !== 1 || !info.size || info.size > limit)
      return null;
    const fingerprint = [
      info.dev,
      info.ino,
      info.size,
      info.mtimeMs,
      info.ctimeMs,
    ].join("/");
    if (previous !== fingerprint) {
      this.observed.set(id, fingerprint);
      return null;
    }
    const file = await open(
      path,
      constants.O_RDONLY |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0),
    );
    try {
      const same = async () => {
        const s = await file.stat();
        return (
          s.isFile() &&
          s.nlink === 1 &&
          [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join("/") === fingerprint
        );
      };
      if (!(await same())) return null;
      const buffer = Buffer.alloc(info.size + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead !== info.size || !(await same())) return null;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, bytesRead),
      );
      return text.trim() ? text : null;
    } finally {
      await file.close();
    }
  }
}
