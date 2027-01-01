import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const token = "test-token-for-bridge-1234567890";
let port;
let child;
let output = "";

before(async () => {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  port = probe.address().port;
  await new Promise((resolveClose) => probe.close(resolveClose));
  child = spawn(process.execPath, [resolve(root, "serve.mjs")], {
    cwd: root,
    env: { ...process.env, PORT: String(port), LUANTI_ARCHITECT_TOKEN: token },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.stderr.on("data", (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  for (let tries = 0; tries < 60; tries++) {
    if (child.exitCode !== null) throw Error(`Bridge exited early: ${output}`);
    try { if ((await fetch(base)).ok) return; } catch {}
    await delay(100);
  }
  throw Error(`Bridge did not start: ${output}`);
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
});

test("chunked bridge upload authenticates, validates, commits, serves and acknowledges", async () => {
  const base = `http://127.0.0.1:${port}`;
  const htmlResponse = await fetch(base);
  assert.equal(htmlResponse.status, 200);
  assert.match(htmlResponse.headers.get("content-type"), /text\/html/);
  assert.match(await htmlResponse.text(), /\.\/dist\/app\.js/);
  const appBundle = await fetch(`${base}/dist/app.js`);
  assert.equal(appBundle.status, 200);
  assert.match(appBundle.headers.get("content-type"), /javascript/);
  const sourceMap = await fetch(`${base}/dist/app.js.map`);
  assert.equal(sourceMap.status, 200);
  assert.match(sourceMap.headers.get("content-type"), /application\/json/);
  const auth = { Authorization: `Bearer ${token}` };
  const status = await fetch(`${base}/api/bridge/status`).then((r) => r.json());
  assert.equal(status.connected, false);
  assert.equal(status.maxBlocks, 2_000_000);
  assert.equal(status.chunkBlocks, 8_000);

  assert.equal((await fetch(`${base}/api/bridge/next`)).status, 401);
  assert.equal((await fetch(`${base}/.secret`)).status, 404);
  assert.equal((await fetch(`${base}/api/bridge/next`, { headers: { Origin: "https://attacker.example", ...auth } })).status, 403);

  await fetch(`${base}/api/bridge/next`, { headers: auth });
  const tooLarge = await fetch(`${base}/api/bridge/jobs`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ origin: { x: 0, y: 0, z: 0 }, blockCount: 2_000_001 }) });
  assert.equal(tooLarge.status, 400);

  const started = await fetch(`${base}/api/bridge/jobs`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ origin: { x: 10, y: 20, z: -3 }, blockCount: 2 }) });
  assert.equal(started.status, 202);
  const { id } = await started.json();
  assert.equal((await fetch(`${base}/api/bridge/next`, { headers: auth }).then((r) => r.json())).job, null);
  const notCommitted = await fetch(`${base}/api/bridge/jobs/${id}/commit`, { method: "POST", headers: auth });
  assert.equal(notCommitted.status, 409);

  const path = `${base}/api/bridge/jobs/${id}/chunks/0`;
  const blocks = [{ x: 0, y: 0, z: 0, node: "stairs:stair_stone", facing: "+x" }, { x: 1, y: 0, z: 0, node: "air" }];
  const badFacing = await fetch(path, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ blocks: [{ ...blocks[0], facing: "north" }, blocks[1]] }) });
  assert.equal(badFacing.status, 400);
  const duplicate = await fetch(path, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ blocks: [blocks[0], blocks[0]] }) });
  assert.equal(duplicate.status, 400);
  const uploaded = await fetch(path, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ blocks }) });
  assert.equal(uploaded.status, 201);
  assert.equal((await uploaded.json()).received, 1);

  const committed = await fetch(`${base}/api/bridge/jobs/${id}/commit`, { method: "POST", headers: auth });
  assert.equal(committed.status, 202);
  const delivered = await fetch(`${base}/api/bridge/next`, { headers: auth }).then((r) => r.json());
  assert.deepEqual(delivered.job, { id, origin: { x: 10, y: 20, z: -3 }, blockCount: 2, chunkCount: 1 });
  const progress = await fetch(`${base}/api/bridge/progress`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id, phase: "preflight", completed: 1, total: 2, message: "Preflight 1 / 2." }) });
  assert.equal(progress.status, 200);
  const progressState = await fetch(`${base}/api/bridge/jobs/${id}`, { headers: auth }).then((r) => r.json());
  assert.equal(progressState.progress.message, "Preflight 1 / 2.");
  const growthProgress = await fetch(`${base}/api/bridge/progress`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id, phase: "grow", completed: 1, total: 1, message: "Grew 1 / 1 saplings." }) });
  assert.equal(growthProgress.status, 200);
  const growthState = await fetch(`${base}/api/bridge/jobs/${id}`, { headers: auth }).then((r) => r.json());
  assert.equal(growthState.progress.phase, "grow");
  assert.equal(growthState.progress.message, "Grew 1 / 1 saplings.");
  const servedChunk = await fetch(path, { headers: auth }).then((r) => r.json());
  assert.deepEqual(servedChunk.blocks, blocks);

  const ack = await fetch(`${base}/api/bridge/ack`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ id, success: true, message: "Applied 2 blocks." }) });
  assert.equal(ack.status, 200);
  const finalStatus = await fetch(`${base}/api/bridge/jobs/${id}`, { headers: auth }).then((r) => r.json());
  assert.equal(finalStatus.status, "completed");
  assert.equal(finalStatus.message, "Applied 2 blocks.");
  assert.equal((await fetch(path, { headers: auth })).status, 404);
});
