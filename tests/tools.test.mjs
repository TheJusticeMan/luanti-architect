import assert from "node:assert/strict";
import { test } from "node:test";
import { BaseTool, ToolRegistry, createBuiltinToolRegistry } from "../dist/tools-test.js";

const settings = {
  activeNode: "default:stonebrick",
  stepFacing: "+x",
  stepWidth: 5,
  roofWidth: 4,
  roofRise: 2,
  roofRun: 3,
  stairsNodeFor: (node) => node === "default:stonebrick" ? "stairs:stair_stonebrick" : node,
};
const start = { x: 4, z: 6 };
const end = { x: 9, z: 10 };
const build = (id, a = start, b = end) => createBuiltinToolRegistry().get(id).buildShape(settings, a, b);

test("every built-in tool is a unique BaseTool registered without static HTML", () => {
  const registry = createBuiltinToolRegistry();
  const tools = registry.all();
  assert.equal(tools.length, 11);
  assert.equal(new Set(tools.map((tool) => tool.id)).size, tools.length);
  assert.ok(tools.every((tool) => tool instanceof BaseTool));
  assert.deepEqual(tools.map((tool) => tool.id), [
    "rect-filled", "rect-hollow", "circle-filled", "circle-hollow", "line",
    "stairs", "step", "roof", "point", "select", "eraser",
  ]);
});

test("drag extensions produce compatible compact shape descriptors", () => {
  assert.deepEqual(build("rect-filled"), { type: "rect", hollow: false, x1: 4, z1: 6, x2: 9, z2: 10, node: "default:stonebrick" });
  assert.equal(build("rect-hollow").hollow, true);
  assert.deepEqual(build("circle-filled"), { type: "circle", hollow: false, cx: 4, cz: 6, r: 6, node: "default:stonebrick" });
  assert.deepEqual(build("line"), { type: "line", x1: 4, z1: 6, x2: 9, z2: 10, node: "default:stonebrick" });
  assert.deepEqual(build("stairs"), { type: "stairs", x1: 4, z1: 6, x2: 9, z2: 6, node: "stairs:stair_stonebrick", facing: "+x" });
  assert.deepEqual(build("step", { x: 8, z: 8 }, { x: 8, z: 8 }), { type: "step", x: 8, z: 8, width: 5, node: "stairs:stair_stonebrick", facing: "+x" });
  assert.deepEqual(build("roof"), { type: "roof", x1: 4, z1: 6, x2: 9, z2: 6, width: 4, rise: 2, run: 3, node: "stairs:stair_stonebrick" });
  assert.deepEqual(build("point", { x: 7, z: 2 }, { x: 7, z: 2 }), { type: "rect", hollow: false, x1: 7, z1: 2, x2: 7, z2: 2, node: "default:stonebrick" });
  assert.equal(createBuiltinToolRegistry().get("select").interaction, "select");
  assert.equal(createBuiltinToolRegistry().get("eraser").interaction, "erase");
});

test("registering one small BaseTool extension is enough to add it to the palette registry", () => {
  class DiamondTool extends BaseTool {
    id = "diamond";
    label = "Diamond";
    interaction = "drag";
    buildShape(_settings, a, b) {
      return { type: "line", x1: a.x, z1: a.z, x2: b.x, z2: b.z, node: "default:stone" };
    }
  }
  const registry = createBuiltinToolRegistry();
  const extension = registry.register(new DiamondTool());
  assert.equal(registry.get("diamond"), extension);
  assert.equal(registry.all().at(-1), extension);
  assert.throws(() => registry.register(new DiamondTool()), /Duplicate tool id/);
});

test("tools share start, update, finish and cancel lifecycle actions", () => {
  const rectangle = createBuiltinToolRegistry().get("rect-filled");
  const initial = { settings, start, point: start };
  const moved = { settings, start, point: end };
  const shape = { type: "rect", hollow: false, x1: 4, z1: 6, x2: 9, z2: 10, node: "default:stonebrick" };

  assert.deepEqual(rectangle.start(initial), { type: "preview", shape: { ...shape, x2: 4, z2: 6 } });
  assert.deepEqual(rectangle.update(moved), { type: "preview", shape });
  assert.deepEqual(rectangle.finish(moved), { type: "commit", shape });
  assert.deepEqual(rectangle.cancel(moved), { type: "none" });
});

test("click, selection and erase tools return intents through the same lifecycle", () => {
  const registry = createBuiltinToolRegistry();
  const point = { x: 8, z: 8 };
  const clickContext = { settings, start: point, point };
  assert.deepEqual(registry.get("step").start(clickContext), {
    type: "commit",
    shape: { type: "step", x: 8, z: 8, width: 5, node: "stairs:stair_stonebrick", facing: "+x" },
  });
  assert.deepEqual(registry.get("step").finish(clickContext), { type: "none" });
  assert.deepEqual(registry.get("select").start({ ...clickContext, hitShapeId: "shape-1", additive: true }), {
    type: "select", shapeId: "shape-1", additive: true,
  });
  assert.deepEqual(registry.get("eraser").start({ ...clickContext, hitShapeId: "shape-1" }), {
    type: "erase", shapeId: "shape-1",
  });
});
