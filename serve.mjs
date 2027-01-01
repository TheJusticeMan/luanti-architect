import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "127.0.0.1";
const MAX_BLOCKS = 2_000_000;
const CHUNK_BLOCKS = 8_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8", ".lua": "text/plain; charset=utf-8" };
const history = new Map();
const storageRoot = resolve(homedir(), ".cache/luanti-architect/jobs");
let activeJob = null;
let lastPollAt = 0;

async function loadToken() {
  if (process.env.LUANTI_ARCHITECT_TOKEN) {
    if (process.env.LUANTI_ARCHITECT_TOKEN.length < 16) throw Error("LUANTI_ARCHITECT_TOKEN must be at least 16 characters.");
    return process.env.LUANTI_ARCHITECT_TOKEN;
  }
  const file = resolve(homedir(), ".config/luanti-architect/bridge-token");
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    const handle = await open(file, "wx", 0o600);
    const token = randomBytes(32).toString("hex");
    await handle.writeFile(token + "\n", "utf8");
    await handle.close();
    return token;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return (await readFile(file, "utf8")).trim();
  }
}
const token = await loadToken();
const tokenBytes = Buffer.from(token);
await mkdir(storageRoot, { recursive: true, mode: 0o700 });

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}
function isAuthorized(req) {
  const auth = req.headers.authorization || "";
  const candidate = Buffer.from(auth.startsWith("Bearer ") ? auth.slice(7) : "");
  return candidate.length === tokenBytes.length && timingSafeEqual(candidate, tokenBytes);
}
function isSameOrigin(req, origin) {
  try { const parsed = new URL(origin); return parsed.protocol === "http:" && parsed.host === req.headers.host; }
  catch { return false; }
}
async function readJson(req, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(req.headers["content-length"] || 0);
  if (declared > maxBytes) throw Object.assign(Error("Request body is too large."), { status: 413 });
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(Error("Request body is too large."), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw Object.assign(Error("Expected a valid JSON request body."), { status: 400 }); }
}
function validateOrigin(input) {
  if (!input || typeof input !== "object") throw Error("Build must include an origin.");
  const origin = {};
  for (const axis of ["x", "y", "z"]) {
    const value = input[axis];
    if (!Number.isSafeInteger(value) || Math.abs(value) > 30_000) throw Error(`Origin ${axis.toUpperCase()} must be a whole number from -30,000 to 30,000.`);
    origin[axis] = value;
  }
  return origin;
}
function validateJobStart(body) {
  if (!body || typeof body !== "object") throw Error("Build request is malformed.");
  const origin = validateOrigin(body.origin);
  const blockCount = body.blockCount;
  if (!Number.isSafeInteger(blockCount) || blockCount < 1 || blockCount > MAX_BLOCKS) throw Error(`Build must contain 1–${MAX_BLOCKS.toLocaleString()} blocks.`);
  const id = randomBytes(16).toString("hex");
  return { id, origin, blockCount, chunkCount: Math.ceil(blockCount / CHUNK_BLOCKS), received: new Set(), status: "uploading", createdAt: Date.now(), updatedAt: Date.now(), storageDir: join(storageRoot, id) };
}
function validateChunk(body, job, chunkIndex) {
  if (!body || !Array.isArray(body.blocks)) throw Error("Chunk must include a blocks array.");
  const expected = Math.min(CHUNK_BLOCKS, job.blockCount - chunkIndex * CHUNK_BLOCKS);
  if (body.blocks.length !== expected) throw Error(`Chunk ${chunkIndex} must contain exactly ${expected} blocks.`);
  const seen = new Set();
  return body.blocks.map((block) => {
    if (!block || typeof block !== "object") throw Error("Every block must be an object.");
    for (const axis of ["x", "y", "z"]) if (!Number.isSafeInteger(block[axis])) throw Error(`Block ${axis.toUpperCase()} coordinates must be whole numbers.`);
    if (block.x < 0 || block.x > 127 || block.z < 0 || block.z > 127 || block.y < -2048 || block.y > 2048) throw Error("A block is outside the allowed plan bounds.");
    for (const axis of ["x", "y", "z"]) if (Math.abs(job.origin[axis] + block[axis]) > 31_000) throw Error("The resulting build position exceeds Luanti's safe map bounds.");
    if (typeof block.node !== "string" || block.node.length > 128 || (block.node !== "air" && !/^[a-z0-9_]+:[a-z0-9_]+$/.test(block.node))) throw Error("A block contains an invalid node name.");
    if (block.facing !== undefined && !["+x", "-x", "+z", "-z"].includes(block.facing)) throw Error("A block has an invalid stair direction.");
    const key = `${block.x},${block.y},${block.z}`;
    if (seen.has(key)) throw Error("The chunk contains duplicate block positions.");
    seen.add(key);
    return { x: block.x, y: block.y, z: block.z, node: block.node, ...(block.facing ? { facing: block.facing } : {}) };
  });
}
function remember(job) {
  history.set(job.id, { id: job.id, status: job.status, blockCount: job.blockCount, message: job.message || "", progress: job.progress || null, createdAt: job.createdAt, updatedAt: Date.now() });
  while (history.size > 20) history.delete(history.keys().next().value);
}
async function discardActiveJob(status, message) {
  if (!activeJob) return;
  const job = activeJob;
  job.status = status;
  job.message = message;
  remember(job);
  activeJob = null;
  await rm(job.storageDir, { recursive: true, force: true }).catch(() => {});
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || `127.0.0.1:${port}`}`);
    if (url.pathname.startsWith("/api/")) {
      const origin = req.headers.origin;
      if (origin && !isSameOrigin(req, origin)) return sendJson(res, 403, { error: "Cross-origin bridge requests are not allowed." });
      if (activeJob?.status === "uploading" && Date.now() - activeJob.updatedAt > UPLOAD_TIMEOUT_MS) await discardActiveJob("failed", "Upload expired before commit.");
      if (req.method === "GET" && url.pathname === "/api/bridge/status") {
        return sendJson(res, 200, { connected: Date.now() - lastPollAt < 12_000 || activeJob?.status === "running", lastSeen: lastPollAt || null, activeJob: activeJob ? { id: activeJob.id, status: activeJob.status, blockCount: activeJob.blockCount, progress: activeJob.progress || null } : null, maxBlocks: MAX_BLOCKS, chunkBlocks: CHUNK_BLOCKS });
      }
      if (!isAuthorized(req)) return sendJson(res, 401, { error: "Invalid bridge token. Copy it from the Luanti Architect server terminal." });
      if (req.method === "GET" && url.pathname === "/api/bridge/next") {
        lastPollAt = Date.now();
        if (activeJob && activeJob.status !== "uploading") {
          if (activeJob.status === "queued") { activeJob.status = "running"; remember(activeJob); }
          return sendJson(res, 200, { job: { id: activeJob.id, origin: activeJob.origin, blockCount: activeJob.blockCount, chunkCount: activeJob.chunkCount } });
        }
        return sendJson(res, 200, { job: null });
      }
      if (req.method === "POST" && url.pathname === "/api/bridge/jobs") {
        if (activeJob) return sendJson(res, 409, { error: "Another build is still uploading or running." });
        if (Date.now() - lastPollAt >= 12_000) return sendJson(res, 503, { error: "Luanti is not connected. Start the target world with the companion mod enabled, then retry." });
        const job = validateJobStart(await readJson(req, 4096));
        await mkdir(job.storageDir, { recursive: true, mode: 0o700 });
        activeJob = job;
        remember(job);
        return sendJson(res, 202, { id: job.id, status: job.status, blockCount: job.blockCount, chunkCount: job.chunkCount, chunkBlocks: CHUNK_BLOCKS });
      }
      const chunkUpload = url.pathname.match(/^\/api\/bridge\/jobs\/([a-f0-9]{32})\/chunks\/(\d+)$/);
      if (req.method === "PUT" && chunkUpload) {
        if (!activeJob || chunkUpload[1] !== activeJob.id) return sendJson(res, 404, { error: "No matching active upload." });
        if (activeJob.status !== "uploading") return sendJson(res, 409, { error: "This build is no longer accepting chunks." });
        const index = Number(chunkUpload[2]);
        if (!Number.isSafeInteger(index) || index < 0 || index >= activeJob.chunkCount) return sendJson(res, 400, { error: "Chunk index is out of range." });
        if (activeJob.received.has(index)) return sendJson(res, 409, { error: "This chunk was already uploaded." });
        const blocks = validateChunk(await readJson(req), activeJob, index);
        const file = join(activeJob.storageDir, `${index}.json`);
        await writeFile(file, JSON.stringify({ blocks }), { flag: "wx", mode: 0o600 });
        activeJob.received.add(index);
        activeJob.updatedAt = Date.now();
        return sendJson(res, 201, { index, received: activeJob.received.size, chunkCount: activeJob.chunkCount });
      }
      const commit = url.pathname.match(/^\/api\/bridge\/jobs\/([a-f0-9]{32})\/commit$/);
      if (req.method === "POST" && commit) {
        if (!activeJob || commit[1] !== activeJob.id || activeJob.status !== "uploading") return sendJson(res, 404, { error: "No matching upload to commit." });
        if (activeJob.received.size !== activeJob.chunkCount) return sendJson(res, 409, { error: `Upload incomplete: received ${activeJob.received.size} of ${activeJob.chunkCount} chunks.` });
        activeJob.status = "queued";
        remember(activeJob);
        return sendJson(res, 202, { id: activeJob.id, status: activeJob.status, blockCount: activeJob.blockCount });
      }
      const cancel = url.pathname.match(/^\/api\/bridge\/jobs\/([a-f0-9]{32})$/);
      if (req.method === "DELETE" && cancel) {
        if (!activeJob || cancel[1] !== activeJob.id || activeJob.status !== "uploading") return sendJson(res, 409, { error: "Only the active upload can be cancelled." });
        await discardActiveJob("failed", "Upload cancelled.");
        return sendJson(res, 200, { ok: true });
      }
      const chunkDownload = url.pathname.match(/^\/api\/bridge\/jobs\/([a-f0-9]{32})\/chunks\/(\d+)$/);
      if (req.method === "GET" && chunkDownload) {
        if (!activeJob || chunkDownload[1] !== activeJob.id || activeJob.status !== "running") return sendJson(res, 404, { error: "No matching active build." });
        const index = Number(chunkDownload[2]);
        if (!Number.isSafeInteger(index) || index < 0 || index >= activeJob.chunkCount) return sendJson(res, 400, { error: "Chunk index is out of range." });
        const content = await readFile(join(activeJob.storageDir, `${index}.json`), "utf8");
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end(content);
      }
      if (req.method === "POST" && url.pathname === "/api/bridge/progress") {
        const body = await readJson(req, 4096);
        if (!Number.isSafeInteger(body.completed) || !Number.isSafeInteger(body.total) || body.completed < 0 || body.total < 1 || body.completed > body.total || !["preflight", "emerge", "apply", "grow"].includes(body.phase)) return sendJson(res, 400, { error: "Invalid build progress." });
        if (!activeJob || body.id !== activeJob.id) {
          const terminal = history.get(body.id);
          if (terminal && ["completed", "failed"].includes(terminal.status)) return sendJson(res, 200, { ok: true, ignored: true });
          return sendJson(res, 404, { error: "No matching active build." });
        }
        if (activeJob.status !== "running") return sendJson(res, 404, { error: "No matching active build." });
        const rank = { preflight: 0, emerge: 1, apply: 2, grow: 3 };
        const previous = activeJob.progress;
        if (previous && (rank[body.phase] < rank[previous.phase] || (body.phase === previous.phase && body.completed < previous.completed))) return sendJson(res, 200, { ok: true, ignored: true });
        activeJob.progress = { phase: body.phase, completed: body.completed, total: body.total, message: typeof body.message === "string" ? body.message.slice(0, 200) : "" };
        remember(activeJob);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/bridge/ack") {
        const body = await readJson(req, 4096);
        if (!activeJob || body.id !== activeJob.id || activeJob.status !== "running") return sendJson(res, 404, { error: "No matching active build." });
        const job = activeJob;
        job.status = body.success === true ? "completed" : "failed";
        job.message = typeof body.message === "string" ? body.message.slice(0, 500) : (job.status === "completed" ? "Build applied." : "Build failed.");
        remember(job);
        activeJob = null;
        await rm(job.storageDir, { recursive: true, force: true }).catch(() => {});
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === "GET" && cancel) {
        const job = history.get(cancel[1]);
        return job ? sendJson(res, 200, job) : sendJson(res, 404, { error: "Build job not found." });
      }
      return sendJson(res, 404, { error: "Unknown bridge endpoint." });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.split("/").some((part) => part.startsWith("."))) throw Error("Invalid path");
    const file = resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (file !== root && !file.startsWith(root + sep)) throw Error("Invalid path");
    const info = await stat(file);
    if (!info.isFile()) throw Error("Not a file");
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Content-Length": info.size, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    if (req.method === "HEAD") return res.end();
    res.end(await readFile(file));
  } catch (error) {
    if (req.url?.startsWith("/api/")) return sendJson(res, error.status || 400, { error: error.message || "Bridge request failed." });
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
});
server.listen(port, host, () => {
  console.log(`Luanti Architect: http://${host}:${port}`);
  console.log(`Luanti bridge token (paste into the app and Luanti config): ${token}`);
  console.log(host === "127.0.0.1" || host === "::1" ? "Bridge bound to loopback only." : "Bridge bound to a network interface; restrict access with a firewall.");
});
