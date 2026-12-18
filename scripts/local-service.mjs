import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { PRODUCT } from "../shared/identity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = process.env.FIGURE_DATA_DIR
  ? path.resolve(process.env.FIGURE_DATA_DIR)
  : path.join(root, ".data");
const portFile = path.join(data, "server.port");
export const instance = createHash("sha256")
  .update(JSON.stringify([root, data, PRODUCT.version]))
  .digest("hex");
const valid = (port) => Number.isInteger(port) && port >= 1 && port <= 65535;
export const localUrl = (port) => {
  if (!valid(port)) throw new Error("Invalid FIGURE_PORT.");
  return "http://127.0.0.1:" + port;
};
export async function readSession(port) {
  const url = localUrl(port);
  try {
    const res = await fetch(url + "/api/session", {
      redirect: "error",
      signal: AbortSignal.timeout(1250),
    });
    if (
      !res.ok ||
      !res.headers.get("content-type")?.includes("application/json")
    )
      return;
    const session = await res.json();
    if (
      session.app === PRODUCT.slug &&
      session.version === PRODUCT.version &&
      session.instance === instance &&
      /^[a-f0-9]{64}$/.test(session.token)
    )
      return session;
  } catch {}
}
export async function rememberPort(port) {
  if (valid(port) && !process.env.FIGURE_PORT) {
    await mkdir(data, { recursive: true });
    await writeFile(portFile, String(port));
  }
}
function available(port) {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen({ port, host: "127.0.0.1", exclusive: true }, () =>
      probe.close(() => resolve(true)),
    );
  });
}
// A data directory's stored origin keeps browser drafts accessible between
// launches. Explicit ports are strict. Never post a project to a different app.
export async function selectService(explicit = process.env.FIGURE_PORT) {
  const remembered = Number(await readFile(portFile, "utf8").catch(() => ""));
  const candidates = explicit
    ? [Number(explicit)]
    : [
        ...new Set([
          ...(valid(remembered) ? [remembered] : []),
          ...Array.from({ length: 12 }, (_, i) => 47831 + i),
        ]),
      ];
  for (const port of candidates) {
    localUrl(port);
    if (await available(port)) return { port, running: false };
    if (await readSession(port)) return { port, running: true };
  }
  throw new Error(
    "No available Cevris Plot port. Check FIGURE_PORT and running instances.",
  );
}
export async function waitForService(port, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  do {
    const session = await readSession(port);
    if (session) return session;
    await wait(350);
  } while (Date.now() < deadline);
  throw new Error("Cevris Plot did not start. Check .data/server-error.log.");
}
if (import.meta.main) {
  if (process.argv[2] === "select")
    console.log(JSON.stringify(await selectService()));
  else if (process.argv[2] === "wait") {
    const port = Number(process.argv[3]);
    await waitForService(port);
    await rememberPort(port);
    console.log(localUrl(port));
  } else throw new Error("Expected select or wait.");
}
