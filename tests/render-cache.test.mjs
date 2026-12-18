import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { exampleProject } from "../shared/examples.mjs";
import { addPanel, emptyComposition } from "../shared/composition.mjs";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "cevris-模拟数据 render-"));
if (process.platform === "win32") process.env.LC_CTYPE = "C.UTF-8";
const renders = path.join(root, "renders");
process.env.FIGURE_DATA_DIR = root;
const { renderProject, closeRWorkers, hash, drawingInput, RENDERER_SOURCE } = await import("../server/runtime.mjs");
const { renderComposition } = await import("../server/composition.mjs");
test.after(async () => {
  closeRWorkers();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 3 });
});
const preview = (project) => renderProject(project, "svg", { preview: true });

test("Windows R diagnostics accept Unicode paths without changing the host locale", {skip: process.platform !== "win32"}, async () => {
  const { diagnostics } = await import("../server/runtime.mjs");
  const status = await diagnostics();
  assert.equal(status.ready, true, status.error);
  assert.equal(process.env.LC_CTYPE, "C.UTF-8");
});

test("each R source version has one snapshot and damaged copies are restored before reuse", async () => {
  const engines = path.join(root, "engines");
  const name = hash(RENDERER_SOURCE) + ".R";
  assert.deepEqual(await fs.readdir(engines), [name]);
  await fs.writeFile(path.join(engines, name), "# truncated");
  const fresh = await import("../server/runtime.mjs?verifySnapshot");
  fresh.closeRWorkers();
  assert.equal(await fs.readFile(path.join(engines, name), "utf8"), RENDERER_SOURCE);
  assert.deepEqual(await fs.readdir(engines), [name]);
});

test("R previews leave no files and keep request-specific warnings and revisions", async () => {
  const sample = exampleProject("bar");
  sample.context = "private-note";
  sample.originalData.source = { name: "private.xlsx", hash: "abcd", base64: "c2VjcmV0" };
  sample.data.source = sample.originalData.source;
  assert.doesNotMatch(JSON.stringify(drawingInput(sample)), /private|c2VjcmV0|originalData/);
  const user = structuredClone(sample);
  user.data.synthetic = false;
  user.context = "";
  user.revision = 9;
  const invalid = structuredClone(user);
  invalid.data.columns = ["n/a"];
  const [a, b] = await Promise.all([
    preview(sample),
    preview(user),
    assert.rejects(preview(invalid), /找不到列/),
  ]);
  assert.match(a.svg, /<svg/);
  assert.equal(a.key, b.key);
  assert.equal(a.metadata.createdAt, b.metadata.createdAt);
  assert(a.metadata.warnings.some((s) => s.includes("模拟数据")));
  assert(!b.metadata.warnings.some((s) => s.includes("模拟数据")));
  assert.equal(b.metadata.projectRevision, 9);
  assert.deepEqual(await fs.readdir(renders), []);

  const exported = await renderProject(user);
  assert.equal(exported.metadata.createdAt, b.metadata.createdAt);
  assert.equal(exported.metadata.outputHash, hash(b.svg));
  assert.equal(await fs.readFile(exported.file, "utf8"), b.svg);
  assert.deepEqual((await fs.readdir(renders)).sort(), [
    b.key + ".svg", b.key + ".svg.json",
  ]);
});

test("overlapping SVG previews and downloads share one complete R result in either order", async () => {
  for (const firstPreview of [true, false]) {
    const p = exampleProject(firstPreview ? "violin" : "scatter");
    const [a, b, c] = await Promise.all([
      firstPreview ? preview(p) : renderProject(p),
      renderProject(p),
      preview(p),
    ]);
    assert.equal(a.metadata.createdAt, b.metadata.createdAt);
    assert.equal(b.metadata.createdAt, c.metadata.createdAt);
    assert.equal(await fs.readFile(b.file, "utf8"), c.svg);
    assert.equal(c.metadata.outputHash, hash(c.svg));
  }
});

test("exports repair incomplete files, same-size corruption and broken sidecars", async () => {
  const p = exampleProject("bar");
  const render = () => renderProject(p, "png");
  const { file, metadata } = await render();
  assert.equal((await render()).metadata.createdAt, metadata.createdAt);
  for (const corrupt of [
    () => fs.truncate(file, 50),
    () => fs.writeFile(file, Buffer.alloc(metadata.outputBytes)),
    () => fs.writeFile(file + ".json", "{"),
  ]) {
    await corrupt();
    const result = await render();
    const bytes = await fs.readFile(result.file);
    assert.equal(bytes.subarray(1, 4).toString(), "PNG");
    assert.equal(bytes.length, result.metadata.outputBytes);
    assert.equal(JSON.parse(await fs.readFile(file + ".json", "utf8")).cacheKey, result.key);
  }
});

test("composition reuse excludes project history and does not hide failed jobs", async () => {
  const p = exampleProject("bar");
  const c = addPanel(emptyComposition(), p, "first");
  const existing = await fs.readdir(renders);
  const frame = await renderComposition(c, "svg", { preview: true });
  assert.deepEqual(await fs.readdir(renders), existing);
  const original = await renderComposition(c);
  assert.equal(await fs.readFile(original.file, "utf8"), frame.svg);
  assert.equal(original.metadata.createdAt, frame.metadata.createdAt);
  assert.equal(original.metadata.panels[0].id, "first");
  c.panels[0].project.revision += 1;
  c.panels[0].project.context = "private-note";
  assert.equal((await renderComposition(c)).metadata.createdAt, original.metadata.createdAt);
  const before = await fs.readdir(renders);
  c.panels[0].project.params.fontFamily = "Cevris Missing Font 99999";
  await assert.rejects(renderComposition(c), /Font unavailable/);
  await assert.rejects(preview(c.panels[0].project), /Font unavailable/);
  assert.deepEqual(await fs.readdir(renders), before);
  assert(before.every((name) => /^[a-f0-9]{64}\.(svg|png)(\.json)?$/.test(name)));
});
