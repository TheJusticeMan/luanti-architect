# Luanti Architect

A browser-based 2D floor-plan editor with a 3D block preview and Lua generator. `index.html` provides document metadata, styles/scripts, and only the app mount point. The visible interface is composed from direct `van.tags` components in `src/ui-shell.ts` and mounted once by `src/ui.ts` with `van.add`; control, canvas, and dynamic-list handlers are supplied as VanJS event props at construction, while only global window events are attached afterward. Dynamic palette, layer, mix, and inspector elements also use VanJS. Editor state and the cached chunked renderer are TypeScript modules under `src/`, bundled with esbuild. The VanJS-powered tool palette is generated from `BaseTool` extensions in `src/tools.ts`, so registered tools need no hand-written toolbar buttons. The searchable Node Library bundles all 435 nodes registered by Minetest Game at source commit `2617ea9081882955f16a98bb0298fab656e351eb` (source LGPL-2.1; swatches are approximate averages of CC BY-SA 3.0 textures, with no textures bundled); engine-only `ignore` is omitted, and hidden multipart/internal nodes are labeled. The catalog stays bundled with the app; project JSON stores only custom node definitions and overrides, not all 435 library entries. In **Select** mode, click a piece and Shift-click others to multi-select. Clicking a node or noise mix applies it to all selected pieces; with nothing selected, it remains the block for new pieces. The **Stairs** tool draws a one-cell-wide ascending run: drag low to high and it snaps to the dominant axis. The **Single Step** tool places an adjustable-width step centered on the clicked tile; choose its facing with the arrows or **R**. The **Roof** tool draws from low eave to ridge; set width along the ridge and a rise:run pitch, then use another slope for the opposite side of a gable. When the pitch skips vertical levels, the roof fills them with full blocks of the base material directly below the raised stair blocks. Stair tools use the game's matching facedir stair variant where one exists; otherwise they place a stepped run of the chosen full block without sending an invalid facedir value. Plan shapes stay compact descriptors and expand only for preview, Lua export, or Run. Use **Zero Y** in the Floors & Elevation header to shift every layer upward so the lowest starts at Y 0; it is one undoable change and does nothing when all layers are already nonnegative. Both Run and generated Lua call the matching Minetest Game `default.grow_new_*_tree(pos)` function after placing apple, jungle, pine, or acacia saplings. Run preflight includes their schematic envelopes in protection and map-bound checks. The target game must register each selected node; Run preflight checks it.

## Run

Requires Node.js 20 or newer and npm.

```sh
npm install
npm run build
node serve.mjs
```

Open <http://127.0.0.1:8080>. `npm run build` runs the TypeScript typecheck and bundles VanJS, the complete UI template, and the editor into the ignored `dist/` directory. Tailwind and Inter/JetBrains Mono are loaded from their CDNs; use an internet connection for the original styling and fonts.

## Adding a tool

Every palette entry derives from `BaseTool` in `src/tools.ts`. For a new drag tool that reuses an existing shape descriptor, add a class like this and register it in `createBuiltinToolRegistry()`:

```ts
class PerimeterTool extends BaseTool {
  readonly id = "perimeter";
  readonly label = "Perimeter";
  readonly interaction = "drag" as const;

  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint) {
    return {
      type: "rect" as const,
      hollow: true,
      x1: start.x, z1: start.z, x2: end.x, z2: end.z,
      node: settings.activeNode,
    };
  }
}

registry.register(new PerimeterTool());
```

Put the class beside the built-ins in `src/tools.ts`; add `registry.register(new PerimeterTool())` before the factory returns. The registry creates its accessible VanJS button; the shared canvas path handles previews, undo, persistence, export, and Run without new toolbar markup or a separate click handler. `BaseTool` provides `start`, `update`, `finish`, and `cancel` lifecycle methods that return editor actions; drag, click, select, and erase use these defaults. Override a lifecycle method only for a genuinely custom gesture, and return an action rather than mutating project state inside the tool. A genuinely new geometry descriptor also needs cell-resolution and Lua-export support so preview, Run, and generated code stay in parity.


## Large-scene preview

The 3D preview builds a 16³ chunked occupancy cache only when the plan changes. It extracts exposed faces once, keeps compact typed-array occupancy/shape metadata, and reuses that surface mesh during rotation and zoom. Visible chunks/faces are culled to the canvas before depth sorting. Mesh construction yields to the browser between batches so large plans do not monopolize the UI thread. At extreme sizes it deterministically reduces cached face detail and labels the preview as LOD; placement estimates above eight million are rejected with a clear message rather than freezing the tab. The Lua VoxelManip mode remains the recommended export for large builds.

## Run in a live Luanti world

The **Run** action sends the resolved plan to one running Luanti world through the included local HTTP bridge and companion mod. It does not execute generated Lua. The browser resolves noise mixes and shape/layer precedence into final node placements; `air` carves and `skip` leaves prior occupancy unchanged. A run supports up to 2,000,000 final blocks and 3,000,000 planned shape placements, uploaded in 8,000-block chunks. Unknown nodes and protected positions reject the whole build during preflight before any node writes begin.

1. Start the app with `node serve.mjs`. It listens only on `127.0.0.1` and prints a random bridge token on first start. The token is stored in `~/.config/luanti-architect/bridge-token` with owner-only permissions.
2. Install `companion_mod/` into the target world's `worldmods/luanti_architect/` directory (rename the folder to `luanti_architect`) and add `load_mod_luanti_architect = true` to that world's `world.mt`.
3. In the Luanti server configuration, allow the mod's HTTP API and set the same token printed by the app:

   ```ini
   secure.http_mods = luanti_architect
   luanti_architect.bridge_url = http://127.0.0.1:8080
   luanti_architect.token = PASTE_THE_PRINTED_TOKEN_HERE
   ```

   Restart the world. The mod polls the local bridge and reports its connection in the server log. Luanti must be built with cURL support. If Luanti runs in a container or on a different machine, `127.0.0.1` will refer to that environment; a reachable bridge address and firewall policy are then required. If Architect itself runs in Docker and the Luanti server is on the host, bind the bridge to the container interface with `HOST=0.0.0.0 node serve.mjs`, publish port 8080 to the host, and restrict it to a trusted local network; do not expose it publicly.
4. In Luanti Architect, press **Run**, paste the token into the dialog, set the anchor/origin, and choose **Send build**. Only design positions are changed; this does not clear the whole grid-sized area. A placed `air` cell removes the world node at that coordinate. Keep only the intended world connected to this bridge while sending a build.

The bridge accepts one active job at a time, stores each 8,000-block upload chunk outside the served project, and deletes those temporary files after completion. Luanti preflights every chunk (registered nodes, bounds, duplicates, protection) before emerging mapblocks and applying small write batches. This avoids one multi-megabyte HTTP response and keeps preflight-before-write behavior for large plans. A rare runtime write failure can still leave a partial build; the server log reports the count. Re-running a successful plan is safe for ordinary node placement. To disconnect, stop the app or remove the companion mod / its HTTP permission.

Project JSON is stored locally in the browser and can be exported/imported. Lua output supports `minetest.set_node` and VoxelManip.
