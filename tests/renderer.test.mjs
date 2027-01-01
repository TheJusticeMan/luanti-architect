import assert from "node:assert/strict";
import { test } from "node:test";
import { getShapeCells } from "../dist/geometry-test.js";
import { createRenderer } from "../dist/renderer3d-test.js";

const GRID = 128;
const HEIGHT = 96;
const expectedVoxels = GRID * GRID * HEIGHT;
const expectedFaces = 2 * (GRID * GRID + GRID * HEIGHT + GRID * HEIGHT);
const project = {
  gridSize: GRID,
  layers: [{
    id: "solid-layer",
    name: "Solid cuboid",
    startY: 0,
    height: HEIGHT,
    visible: true,
    shapes: [{ id: "cuboid", type: "rect", x1: 0, z1: 0, x2: GRID - 1, z2: GRID - 1, node: "default:stone" }],
  }],
};
const cells = Array.from({ length: GRID * GRID }, (_, i) => [i % GRID, Math.floor(i / GRID)]);
const context = {
  setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, fillText() {},
  set fillStyle(_value) {}, set font(_value) {}, set textAlign(_value) {}, set lineWidth(_value) {}, set strokeStyle(_value) {},
};
const canvas = {
  width: 0,
  height: 0,
  getContext: () => context,
  getBoundingClientRect: () => ({ width: 800, height: 600 }),
};

function waitForBuild(renderer, target, timeoutMs = 120_000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      const stats = renderer.stats();
      if (stats.buildCount >= target) return resolve(stats);
      if (Date.now() - started > timeoutMs) return reject(new Error(`Timed out waiting for renderer build ${target}; latest stats: ${JSON.stringify(stats)}`));
      setTimeout(check, 25);
    };
    check();
  });
}

test("128×128×96 cuboid keeps exact occupancy/surface counts and camera-only redraws reuse the mesh", { timeout: 180_000 }, async () => {
  const priorWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
  const renderer = createRenderer({
    canvas,
    getProject: () => project,
    getShapeCells: () => cells,
    resolveBlock: (node) => ({ node, color: "#78828c" }),
  });
  renderer.render({ yaw: Math.PI / 4, pitch: 0.58, zoom: 1 });
  renderer.invalidate();
  const built = await waitForBuild(renderer, 1);
  assert.equal(built.voxels, expectedVoxels);
  assert.equal(built.faces, expectedFaces);
  assert.ok(built.buildMs > 0);
  assert.equal(built.buildCount, 1);

  renderer.render({ yaw: 0, pitch: 0.3, zoom: 1.2 });
  renderer.render({ yaw: Math.PI / 2, pitch: 1.4, zoom: 0.8 });
  assert.equal(renderer.stats().buildCount, built.buildCount);
  assert.equal(renderer.stats().voxels, expectedVoxels);
  assert.equal(renderer.stats().faces, expectedFaces);

  project.layers[0].shapes[0].node = "default:stonebrick";
  renderer.invalidate();
  const rebuilt = await waitForBuild(renderer, 2);
  assert.equal(rebuilt.buildCount, 2);
  assert.equal(rebuilt.voxels, expectedVoxels);
  renderer.render({ yaw: Math.PI / 3, pitch: 0.7, zoom: 1.1 });
  assert.equal(renderer.stats().buildCount, rebuilt.buildCount);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});

test("2:1 roof preview stamps surface stairs and full-block gap fillers", { timeout: 30_000 }, async () => {
  const priorWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 1 };
  try {
    const shape = { id: "roof", type: "roof", x1: 4, z1: 6, x2: 6, z2: 6, width: 2, rise: 2, run: 1, node: "stairs:stair_stonebrick" };
    const roles = new Map();
    const renderer = createRenderer({
      canvas,
      getProject: () => ({ gridSize: 8, layers: [{ id: "roof-layer", name: "Roof", startY: 0, height: 1, visible: true, shapes: [shape] }] }),
      getShapeCells,
      resolveBlock: (node, x, y, z, isStair) => {
        roles.set(`${x},${y},${z}`, { node, isStair });
        return { node: isStair ? "stairs:stair_stonebrick" : "default:stonebrick", color: "#78828c" };
      },
    });
    renderer.render({ yaw: Math.PI / 4, pitch: 0.58, zoom: 1 });
    renderer.invalidate();
    const built = await waitForBuild(renderer, 1);
    assert.equal(built.voxels, 10);
    assert.equal([...roles.values()].filter((role) => role.isStair === true).length, 6);
    assert.equal([...roles.values()].filter((role) => role.isStair === false).length, 4);
    assert.equal(roles.get("5,1,6")?.isStair, false);
    assert.equal(roles.get("5,2,6")?.isStair, true);
    assert.equal(roles.get("4,1,6"), undefined);
    assert.ok([...roles.values()].every((role) => role.node === shape.node));
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }
});
