// Dependency-free bootstrap client: Node/OpenSSL, not Schannel/WinHTTP.
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs/promises';
import { createWriteStream, createReadStream, realpathSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
export async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function allowedURL(value) {
  const url = new URL(value);
  if (url.username || url.password) throw new Error('Credentials in URLs are not supported.');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    throw new Error('Downloads require HTTPS; HTTP is allowed only for loopback tests.');
  return url;
}
async function responseFor(value, { signal, headerTimeoutMs }, accept = '*/*', redirects = 0) {
  const url = allowedURL(value), transport = url.protocol === 'https:' ? https : http;
  const agent = new transport.Agent({ proxyEnv: process.env });
  try {
    const response = await new Promise((resolve, reject) => {
      // Cover DNS, proxy negotiation, TCP, TLS and the wait for headers. A
      // socket idle timeout alone does not bound a stalled DNS/TCP handshake.
      const request = transport.get(url, { agent, signal, headers: { 'User-Agent': 'Cevris-Plot-Installer', Accept: accept } });
      const timer = setTimeout(() => {
        const error = new Error(`Timed out waiting for a response from ${url.host}.`);
        request.destroy(error);
        reject(error);
      }, headerTimeoutMs);
      request.once('response', response => { clearTimeout(timer); resolve(response); });
      request.once('error', error => { clearTimeout(timer); reject(error); });
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
      response.resume(); agent.destroy();
      if (redirects >= 5 || !response.headers.location) throw new Error('Too many redirects or missing Location.');
      const next = allowedURL(new URL(response.headers.location, url));
      if (url.protocol === 'https:' && next.protocol !== 'https:') throw new Error('Refusing HTTPS downgrade.');
      return responseFor(next, { signal, headerTimeoutMs }, accept, redirects + 1);
    }
    if (response.statusCode !== 200) {
      response.resume();
      const error = new Error(`HTTP ${response.statusCode} from ${url.origin}${url.pathname}`);
      error.status = response.statusCode; throw error;
    }
    return { response, agent };
  } catch (error) { agent.destroy(); throw error; }
}
function releaseAsset(url) {
  if (url.origin !== 'https://github.com' || url.search || url.hash) return null;
  const parts = /^\/([\w.-]+)\/([\w.-]+)\/releases\/download\/([\w.+-]+)\/([\w.+-]+)$/.exec(url.pathname);
  if (!parts) return null;
  const [, owner, repo, tag, name] = parts;
  return { base: `https://api.github.com/repos/${owner}/${repo}/releases`, tag, name };
}

async function githubResponse({base, tag, name}, timing) {
  const {response, agent} = await responseFor(`${base}/tags/${encodeURIComponent(tag)}`, timing, 'application/vnd.github+json');
  let release;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response) {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) throw new Error('GitHub release metadata exceeds 2 MiB.');
      chunks.push(chunk);
    }
    try { release = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('Invalid GitHub release metadata.'); }
  } finally { agent.destroy(); }
  const asset = Array.isArray(release?.assets) && release.assets.find(item => item?.name === name);
  if (release?.tag_name !== tag || !Number.isSafeInteger(asset?.id) || asset.id <= 0)
    throw new Error('GitHub did not return the requested release asset.');
  // Construct the official API URL from the numeric ID. Never use a URL or
  // checksum supplied by metadata in place of the pinned installer values.
  return responseFor(`${base}/assets/${asset.id}`, timing, 'application/octet-stream');
}

export async function download(url, destination, { checksum, attempts = 3, timeoutMs = 180000, headerTimeoutMs = 15000, retryMs = 1200, log = console.error } = {}) {
  const source = allowedURL(url);
  if (checksum && !/^[a-f0-9]{64}$/i.test(checksum)) throw new Error('Invalid SHA-256.');
  await fs.mkdir(path.dirname(path.resolve(destination)), { recursive: true });
  if (checksum && await sha256(destination).catch(() => '') === checksum.toLowerCase()) return { cached: true };
  const github = checksum && releaseAsset(source);
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const temporary = destination + '.' + randomUUID() + '.part';
    let agent;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const timing = { signal: controller.signal, headerTimeoutMs };
      // Use the existing retry budget. An API rate limit still leaves a final
      // attempt on the public release URL. No login or API token is required.
      const viaAPI = github && attempt === 2;
      if (viaAPI) log('Retrying pinned release via the public GitHub API.');
      const result = viaAPI ? await githubResponse(github, timing) : await responseFor(source, timing);
      agent = result.agent;
      await pipeline(result.response, createWriteStream(temporary, { flags: 'wx' }), { signal: controller.signal });
      if (checksum && await sha256(temporary) !== checksum.toLowerCase()) throw new Error('SHA-256 mismatch.');
      await fs.rename(temporary, destination);
      return { cached: false };
    } catch (error) {
      lastError = error; log(`Download attempt ${attempt}/${attempts}: ${error.message}`);
      if (!github && [400, 401, 403, 404].includes(error.status)) break;
    } finally { clearTimeout(timer); agent?.destroy(); await fs.rm(temporary, { force: true }); }
    if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, retryMs));
  }
  throw lastError;
}
// Windows may pass an 8.3 short path while import.meta.url uses its long form.
if (import.meta.main ?? (process.argv[1] && existsSync(process.argv[1]) &&
    realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url)))) {
  const [url, destination, checksum] = process.argv.slice(2);
  try {
    if (!url || !destination) throw new Error('Usage: node download.mjs HTTPS_URL OUTPUT [SHA256]');
    await download(url, destination, { checksum });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
