import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the document mounts a complete set of direct VanJS app components", async () => {
  const [index, shell, mount, main] = await Promise.all([
    read("../index.html"),
    read("../src/ui-shell.ts"),
    read("../src/ui.ts"),
    read("../src/main.ts"),
  ]);

  const body = index.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1].trim();
  assert.equal(body, '<div id="appMount"></div>');
  assert.ok(index.indexOf('src="./node-catalog.js"') < index.indexOf('src="./dist/app.js"'));
  assert.match(shell, /const htmlTags = Object\.fromEntries/);
  assert.match(shell, /van\.tags as any/);
  assert.match(shell, /function AppHeader\(\): HTMLElement/);
  assert.match(shell, /function AppWorkspace\(\): HTMLElement/);
  assert.match(shell, /function ToolSidebar\(\): HTMLElement/);
  assert.match(shell, /function EditorArea\(\): HTMLElement/);
  assert.match(shell, /function InspectorSidebar\(\): HTMLElement/);
  assert.match(shell, /function RunModal\(\): HTMLElement/);
  assert.match(shell, /function MixModal\(\): HTMLElement/);
  assert.match(shell, /function withInlineEvents/);
  assert.match(mount, /van\.add\(parent, \.\.\.createAppShell\(events\)\)/);
  assert.doesNotMatch(mount, /DOMParser|innerHTML/);
  assert.match(main, /const vanElement/);
  assert.match(main, /getShapeCells as resolveShapeCells/);
  assert.match(main, /shape\.type==="roof"&&isStair===false/);
  assert.match(main, /for\(const \[x,z,offset,facing,isStair\] of cells\)/);
  assert.match(main, /lines\.push\(roofRunLua\(\)\)/);
  assert.match(main, /FULL_BLOCK_VARIANTS\[stair\]=base/);
  assert.doesNotMatch(main, /document\.createElement\(|new Option\(/);
  assert.doesNotMatch(main, /\.on(?:click|change|input|contextmenu|pointerdown|pointermove|pointerup|wheel)\s*=/);
  assert.doesNotMatch(main, /(?:gridCanvas|preview3DCanvas|document|runModal)\.addEventListener\(/);

  const ids = [...shell.matchAll(/(?:["']id["']|id)\s*:\s*"([^"]+)"/g)].map(([, id]) => id);
  assert.ok(ids.length >= 50, `Expected the full UI, found ${ids.length} IDs`);
  assert.equal(new Set(ids).size, ids.length, "UI shell IDs must be unique");
  for (const id of ["toolGrid", "nodePalette", "gridCanvas", "preview3DCanvas", "layersList", "runModal", "mixModal", "toast"]) {
    assert.ok(ids.includes(id), `VanJS shell is missing #${id}`);
  }
});
