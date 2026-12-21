import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  writeFile,
  link,
  symlink,
  rm,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { OutsideFolder } from "./outside-folder.ts";
test("a local dedicated folder, regular bounded files and consecutive stable observations", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "専用-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "箱");
  await mkdir(path);
  const folder = new OutsideFolder(root);
  await assert.rejects(folder.prepare(path, [root]));
  await mkdir(join(root, ".git"));
  await assert.rejects(new OutsideFolder().prepare(path, []));
  await folder.prepare(path, []);
  await assert.rejects(folder.answer(path, "../elsewhere"));
  const id = crypto.randomUUID();
  const file = join(path, "outbox", id + ".md");
  const read = () => folder.answer(path, id);
  await writeFile(file, "a".repeat(65537));
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  await writeFile(file, "途中");
  assert.equal(await read(), null);
  await writeFile(file, "途中から完成");
  assert.equal(await read(), null);
  assert.equal(await read(), "途中から完成");
  await unlink(file);
  const other = join(root, "other");
  await writeFile(other, "private");
  await link(other, file);
  assert.equal(await read(), null);
  assert.equal(await read(), null);
  await unlink(file);
  await symlink(join(path, "inbox"), file, "junction");
  assert.equal(await read(), null);
  assert.equal(await read(), null);
});
