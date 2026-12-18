import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { parseProject, validateData, reconcileColors } from "./model.mjs";
import { createRPool } from "./r-workers.mjs";
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const DATA = path.resolve(
  process.env.FIGURE_DATA_DIR || path.join(ROOT, ".data"),
);
const runtimeConfig = await fs.readFile(path.join(ROOT, '.runtime', 'runtime.json'), 'utf8')
  .then(text => JSON.parse(text.replace(/^\uFEFF/, '')))
  .catch(error => { if (error.code === 'ENOENT') return {}; throw error; });
export const R_LIBRARIES = [path.join(ROOT, '.runtime', 'library'), process.env.FIGURE_R_LIBS || runtimeConfig.rLibrary].filter(Boolean).join(path.delimiter);
const configuredR =
  process.env.FIGURE_RSCRIPT ||
  (runtimeConfig.rscript ? path.resolve(ROOT, runtimeConfig.rscript) : '') ||
  path.join(
    ROOT,
    ".runtime",
    "R",
    "bin",
    process.platform === "win32" ? "Rscript.exe" : "Rscript",
  );
// Windows bin/Rscript.exe is a launcher that spawns bin/x64/Rscript.exe.
// Use the actual interpreter so timeouts and shutdown also stop computation.
const directR = path.join(path.dirname(configuredR), "x64", "Rscript.exe");
export const RSCRIPT = process.platform === "win32" &&
  await fs.access(directR).then(() => true, () => false) ? directR : configuredR;
export const hash = (value) =>
  createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");
const rendererMain = await fs.readFile(
  path.join(ROOT, "r", "renderer.R"),
  "utf8",
);
export const RENDERER_SOURCE = rendererMain
  .replace(
    "# INLINE_COMPOSITION",
    await fs.readFile(path.join(ROOT, "r", "composition.R"), "utf8"),
  )
  .replace(
    "# INLINE_RAINCLOUD_PACK",
    await fs.readFile(path.join(ROOT, "r", "raincloud.R"), "utf8"),
  )
  .replace(
    "# INLINE_RECIPE_PACK",
    await fs.readFile(path.join(ROOT, "r", "recipes-v3.R"), "utf8"),
  )
  .replace(
    "# INLINE_RESEARCH_PACK",
    await fs.readFile(path.join(ROOT, "r", "recipes-v4.R"), "utf8"),
  )
  .replace(
    "# INLINE_VARIANT_PACK",
    await fs.readFile(path.join(ROOT, "r", "recipes-v6.R"), "utf8"),
  );
const rendererVersion = hash(RENDERER_SOURCE);
// A CLI invocation and the server can share the same immutable R snapshot.
// Check its contents before reuse, never execute an existing file by name alone.
const rendererSnapshot = path.join(DATA, "engines", rendererVersion + ".R");
const savedSource = await fs.readFile(rendererSnapshot, "utf8").catch((error) => {
  if (error.code !== "ENOENT") throw error;
});
if (savedSource !== RENDERER_SOURCE) await writeAtomic(rendererSnapshot, RENDERER_SOURCE);
async function writeAtomic(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(tmp, content, { flag: "wx" });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
export async function writeJSON(file, value) {
  await writeAtomic(file, JSON.stringify(value, null, 2));
}
export async function readJSON(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}
// Windows R cannot use the Unix LC_CTYPE=C.UTF-8 injected by some agent hosts.
// Normalize only the child process so Unicode project and output paths survive.
export function rEnvironment() {
  const env = { ...process.env, R_LIBS_USER: R_LIBRARIES };
  if (process.platform === "win32") {
    for (const key of Object.keys(env)) {
      if (/^(LC_ALL|LC_CTYPE|LANG)$/i.test(key)) delete env[key];
    }
  }
  return env;
}
const rPool = createRPool({
  executable: RSCRIPT,
  script: rendererSnapshot,
  cwd: ROOT,
  env: rEnvironment(),
});
export const closeRWorkers = () => rPool.close();
export const prewarmRWorkers = () =>
  Promise.all([rPool.run(["--warmup"]), rPool.run(["--warmup"])]);
export function runR(args, timeout = 90000) {
  if (args[0] !== "--diagnostics") return rPool.run(args, timeout);
  return new Promise((resolve, reject) => {
    const child = spawn(RSCRIPT, ["--vanilla", rendererSnapshot, ...args], {
      cwd: ROOT,
      windowsHide: true,
      env: rEnvironment(),
    });
    let stdout = "",
      stderr = "",
      settled = false;
    const timer = setTimeout(() => {
      settled = true;
      child.kill();
      reject(new Error("绘图超过90秒，请减少数据量后重试"));
    }, timeout);
    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      if (!settled)
        reject(new Error("R 环境不可用，请运行首次安装。" + e.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (settled) return;
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.slice(-3500) || "R 绘图失败"));
    });
  });
}
export async function diagnostics() {
  try {
    const r = await runR(["--diagnostics"]);
    return { ready: true, ...JSON.parse(r.stdout) };
  } catch (e) {
    return { ready: false, error: e.message };
  }
}
// The R process reads this projection only. Never spool uploaded attachments,
// originalData, experiment notes or edit history into the render cache.
export function drawingInput(p) {
  return {
    recipeId: p.recipeId,
    data: { columns: p.data.columns, rows: p.data.rows },
    mapping: p.mapping,
    params: p.params,
    colors: p.colors,
    labels: p.labels,
    groupOrder: p.groupOrder,
  };
}
function artifactKey(input, format) {
  return hash({ rendererVersion, input, format });
}
export function renderKey(p, format = "svg") {
  return artifactKey(drawingInput(p), format);
}
const inFlight = new Map(), publishing = new Map();
function once(map, key, run) {
  if (!map.has(key)) map.set(key, run().finally(() => map.delete(key)));
  return map.get(key);
}

// A slider drag can produce dozens of frames. Keep only recent SVGs, with a
// separate byte limit for dense plots. Download URLs still use persistent files.
const previews = new Map(), previewBudget = 16 * 1024 * 1024;
let previewBytes = 0;
function recentPreview(key) {
  const hit = previews.get(key);
  if (!hit) return;
  previews.delete(key);
  previews.set(key, hit);
  return { svg: hit.svg, metadata: JSON.parse(hit.json) };
}
function rememberPreview(key, svg, metadata) {
  if (previews.has(key)) return;
  const json = JSON.stringify(metadata);
  const size = Buffer.byteLength(svg) + Buffer.byteLength(json);
  if (size > previewBudget) return;
  while (previews.size >= 24 || previewBytes + size > previewBudget) {
    const oldest = previews.keys().next().value;
    previewBytes -= previews.get(oldest).size;
    previews.delete(oldest);
  }
  previews.set(key, { svg, json, size });
  previewBytes += size;
}
async function fileHash(file) {
  const digest = createHash("sha256");
  for await (const bytes of createReadStream(file)) digest.update(bytes);
  return digest.digest("hex");
}
async function cachedArtifact(file, key, format, input) {
  try {
    const metadata = await readJSON(file + ".json");
    if (metadata?.cacheKey !== key || metadata.format !== format ||
        metadata.rendererHash !== rendererVersion || !metadata.outputHash ||
        (input.data ? !Array.isArray(metadata.rendererWarnings) :
          !Array.isArray(metadata.panels)) ||
        (await fs.stat(file)).size !== metadata.outputBytes ||
        (await fileHash(file)) !== metadata.outputHash) return;
    return { file, metadata };
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
}
async function publish(staged, file, metadata) {
  // The sidecar is the commit marker. A crash between the two renames yields
  // a cache miss on the next request, never a half-written R output.
  await fs.rename(staged, file);
  await writeJSON(file + ".json", metadata);
  return { file, metadata };
}
async function renderOnce(input, format, key, file, preview) {
  const disk = await cachedArtifact(file, key, format, input);
  if (disk) return disk;
  const cached = recentPreview(key);
  if (cached) return cached;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const staged = path.join(path.dirname(file), randomUUID() + "." + format);
  const spec = staged + ".input.json";
  try {
    await fs.writeFile(spec, JSON.stringify(input), { flag: "wx" });
    const timing = await runR([spec, staged, format]);
    const metadata = await readJSON(staged + ".json");
    metadata.outputBytes = (await fs.stat(staged)).size;
    if (!metadata.outputBytes || metadata.format !== format)
      throw new Error("绘图文件为空或格式错误，请重试");
    metadata.cacheKey = key;
    metadata.rendererHash = rendererVersion;
    metadata.createdAt = new Date().toISOString();
    metadata.renderMs = timing.renderMs;
    metadata.warmWorker = timing.warm;
    if (input.data) {
      metadata.inputHash = hash(input.data.rows);
      metadata.rendererWarnings = [metadata.warnings ?? []].flat();
      metadata.warnings = metadata.rendererWarnings;
    }
    if (preview) {
      const svg = await fs.readFile(staged, "utf8");
      metadata.outputHash = hash(svg);
      return { svg, metadata };
    }
    metadata.outputHash = await fileHash(staged);
    return await publish(staged, file, metadata);
  } finally {
    await Promise.all([spec, staged, staged + ".json"].map((name) =>
      fs.rm(name, { force: true, maxRetries: 3 })));
  }
}

export async function renderArtifact(input, format, preview = false) {
  if (!["svg", "png", "pdf", "tiff"].includes(format) ||
      (preview && format !== "svg")) throw new Error("不支持的导出格式");
  const key = artifactKey(input, format);
  const file = path.join(DATA, "renders", key + "." + format);
  const result = (preview && recentPreview(key)) ||
    await once(inFlight, key, () => renderOnce(input, format, key, file, preview));
  if (preview) {
    const svg = result.svg ?? await fs.readFile(file, "utf8");
    rememberPreview(key, svg, result.metadata);
    return { key, format, svg, metadata: result.metadata };
  }
  // An export can join a preview already in flight, or reuse a recent frame.
  // Publish the exact R-generated SVG, never the browser's provisional view.
  if (!result.file) await once(publishing, key, async () => {
    const staged = path.join(path.dirname(file), randomUUID() + ".svg");
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(staged, result.svg, { flag: "wx" });
      await publish(staged, file, result.metadata);
    } finally { await fs.rm(staged, { force: true }); }
  });
  return { key, format, file, metadata: result.metadata };
}

export async function renderProject(raw, format = "svg", { preview = false } = {}) {
  const p = reconcileColors(parseProject(raw, { snapshot: !preview }));
  const result = await renderSingle(drawingInput(p), format, p.revision, validateData(p), preview);
  return { ...result, project: p };
}
async function renderSingle(input, format, revision, check, preview = false) {
  // Validate each caller before sharing work with another request.
  if (!check.ok) throw new Error(check.issues.join("；"));
  const result = await renderArtifact(input, format, preview);
  return {
    ...result,
    check,
    metadata: {
      ...result.metadata,
      projectRevision: revision,
      warnings: [...check.warnings, ...result.metadata.rendererWarnings],
    },
  };
}
const jobs = new Map(),
  queue = [];
let active = 0;
export function enqueue(project, format, check = validateData(project)) {
  if (queue.length > 40) throw new Error("待处理任务过多，请稍后重试");
  const id = randomUUID(),
    job = { id, status: "queued", created: Date.now() };
  jobs.set(id, job);
  // /api/render already parsed and checked the data. The waiting queue only
  // needs drawing inputs, not a second copy of the full project and attachment.
  queue.push({ job, input: drawingInput(project), revision: project.revision, check, format });
  pump();
  return job;
}
function pump() {
  while (active < 2 && queue.length) {
    const { job, input, revision, check, format } = queue.shift();
    active++;
    job.status = "running";
    renderSingle(input, format, revision, check)
      .then(
        (r) =>
          Object.assign(job, {
            status: "done",
            url: "/api/files/" + r.key + "." + format,
            metadata: r.metadata,
            check: r.check,
            revision,
          }),
        (e) => Object.assign(job, { status: "error", error: e.message }),
      )
      .finally(() => {
        active--;
        pump();
      });
  }
  for (const [id, j] of jobs)
    if (
      j.created < Date.now() - 3600000 &&
      !["running", "queued"].includes(j.status)
    )
      jobs.delete(id);
}
export const getJob = (id) => jobs.get(id);
