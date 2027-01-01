import van from "vanjs-core";

const SVG_NS = "http://www.w3.org/2000/svg";
export type UIEventMap = Record<string, Record<string, (event: any) => void>>;
type TagFactory = (props?: any, ...children: any[]) => any;
let uiEventMap: UIEventMap = {};

function withInlineEvents(factory: TagFactory): TagFactory {
  return (props, ...children) => {
    if (props && typeof props === "object" && !Array.isArray(props) && !(props instanceof Node)) {
      const key = typeof props.id === "string"
        ? props.id
        : props["data-step-facing"] !== undefined
          ? `stepFacing:${props["data-step-facing"]}`
          : props["data-angle"] !== undefined
            ? `angle:${props["data-angle"]}`
            : undefined;
      if (key && uiEventMap[key]) props = { ...props, ...uiEventMap[key] };
    }
    return factory(props, ...children);
  };
}

const htmlTags = Object.fromEntries(
  ["aside", "button", "canvas", "code", "div", "h1", "h2", "header", "input", "label", "main", "option", "p", "pre", "section", "select", "span", "strong"]
    .map((tag) => [tag, withInlineEvents((van.tags as any)[tag])]),
) as Record<string, TagFactory>;
const svgTags = Object.fromEntries(
  ["path", "svg"].map((tag) => [tag, withInlineEvents((van.tags(SVG_NS) as any)[tag])]),
) as Record<string, TagFactory>;
const { aside, button, canvas, code, div, h1, h2, header, input, label, main, option, p, pre, section, select, span, strong } = htmlTags;
const { path: svgPath, svg: svgSvg } = svgTags;

function AppHeader(): HTMLElement {
  return header(
      {
        "class": "h-12 bg-cad-panel border-b border-cad-border px-3 flex items-center justify-between gap-2 shrink-0 z-20",
      },
      div(
        {
          "class": "flex items-center gap-2.5 min-w-0",
        },
        div(
          {
            "class": "w-7 h-7 rounded-md bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center shadow-sm shrink-0",
          },
          svgSvg(
            {
              "class": "w-4 h-4 text-white",
              "viewBox": "0 0 24 24",
              "fill": "none",
              "stroke": "currentColor",
              "stroke-width": "2",
            },
            svgPath(
              {
                "d": "M12 2L2 7l10 5 10-5-10-5z",
              },
            ),
            svgPath(
              {
                "d": "M2 17l10 5 10-5",
              },
            ),
            svgPath(
              {
                "d": "M2 12l10 5 10-5",
              },
            ),
          ),
        ),
        div(
          {
            "class": "truncate",
          },
          h1(
            {
              "class": "text-sm font-semibold tracking-tight text-slate-100 leading-none truncate",
            },
            "Luanti Architect",
          ),
          p(
            {
              "class": "text-[10px] text-slate-400 leading-tight hidden sm:block",
            },
            "2D Floor Plan → 3D Lua Code Generator",
          ),
        ),
      ),
      div(
        {
          "class": "flex items-center bg-cad-bg p-0.5 rounded-lg border border-cad-border",
        },
        button(
          {
            "id": "viewMode2D",
            "class": "px-2.5 py-1 text-xs font-medium rounded-md bg-blue-600 text-white transition",
            "type": "button",
          },
          "2D Plan",
        ),
        button(
          {
            "id": "viewModeSplit",
            "class": "px-2.5 py-1 text-xs font-medium rounded-md text-slate-400 hover:text-slate-200 transition hidden md:inline-block",
            "type": "button",
          },
          "Split",
        ),
        button(
          {
            "id": "viewMode3D",
            "class": "px-2.5 py-1 text-xs font-medium rounded-md text-slate-400 hover:text-slate-200 transition",
            "type": "button",
          },
          "3D Preview",
        ),
      ),
      div(
        {
          "class": "flex items-center gap-1.5 shrink-0",
        },
        button(
          {
            "id": "btnLoadExample",
            "class": "px-2.5 py-1.5 text-xs font-medium rounded-md bg-cad-surface hover:bg-slate-700 border border-cad-border text-amber-300 transition flex items-center gap-1",
            "title": "Load multi-layer Watchtower example",
            "type": "button",
          },
          "Example Tower",
        ),
        button(
          {
            "id": "btnUndo",
            "class": "p-1.5 rounded-md bg-cad-surface hover:bg-slate-700 border border-cad-border text-slate-300 transition disabled:opacity-40",
            "title": "Undo (Ctrl+Z)",
            "disabled": true,
            "type": "button",
          },
          "↶",
        ),
        button(
          {
            "id": "btnExportJSON",
            "class": "p-1.5 rounded-md bg-cad-surface hover:bg-slate-700 border border-cad-border text-slate-300 transition",
            "title": "Save Project JSON",
            "type": "button",
          },
          "Save",
        ),
        button(
          {
            "id": "btnRunLuanti",
            "class": "px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 hover:bg-emerald-600 border border-emerald-500/50 text-white transition",
            "title": "Apply this plan to the running Luanti world",
            "type": "button",
          },
          "Run",
        ),
        label(
          {
            "class": "p-1.5 rounded-md bg-cad-surface hover:bg-slate-700 border border-cad-border text-slate-300 transition cursor-pointer",
            "title": "Load Project JSON",
          },
          "Load JSON",
          input(
            {
              "id": "inputImportJSON",
              "type": "file",
              "accept": ".json",
              "class": "hidden",
            },
          ),
        ),
        button(
          {
            "id": "btnClearProject",
            "class": "p-1.5 rounded-md bg-cad-surface hover:bg-rose-900/60 border border-cad-border text-slate-400 hover:text-rose-300 transition",
            "title": "Clear All Layers",
            "type": "button",
          },
          "Clear",
        ),
      ),
    );
}

function ToolSidebar(): HTMLElement {
  return aside(
      {
        "class": "w-full lg:w-60 bg-cad-panel border-b lg:border-b-0 lg:border-r border-cad-border flex flex-row lg:flex-col shrink-0 overflow-x-auto lg:overflow-y-auto",
      },
      div(
        {
          "class": "p-3 border-r lg:border-r-0 lg:border-b border-cad-border shrink-0",
        },
        div(
          {
            "class": "text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-2",
          },
          "Tools",
        ),
        div(
          {
            "class": "grid grid-cols-4 lg:grid-cols-2 gap-1.5",
            "id": "toolGrid",
            "role": "toolbar",
            "aria-label": "Drawing tools",
          },
        ),
        div(
          {
            "id": "stepFacingControl",
            "class": "hidden mt-2 pt-2 border-t border-cad-border",
          },
          div(
            {
              "class": "text-[10px] text-slate-400 mb-1",
            },
            "Single-step facing ",
            span(
              {
                "class": "text-slate-500",
              },
              "(R rotates)",
            ),
          ),
          div(
            {
              "class": "grid grid-cols-4 gap-1",
            },
            button(
              {
                "data-step-facing": "+x",
                "class": "step-facing-btn",
                "title": "Face +X",
                "type": "button",
              },
              "→",
            ),
            button(
              {
                "data-step-facing": "-x",
                "class": "step-facing-btn",
                "title": "Face -X",
                "type": "button",
              },
              "←",
            ),
            button(
              {
                "data-step-facing": "+z",
                "class": "step-facing-btn",
                "title": "Face +Z",
                "type": "button",
              },
              "↓",
            ),
            button(
              {
                "data-step-facing": "-z",
                "class": "step-facing-btn",
                "title": "Face -Z",
                "type": "button",
              },
              "↑",
            ),
          ),
          label(
            {
              "class": "block mt-2 text-[10px] text-slate-400",
            },
            "Width across the step\n              ",
            input(
              {
                "id": "stepWidthInput",
                "type": "number",
                "min": "1",
                "max": "128",
                "value": "1",
                "class": "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1 font-mono text-slate-100",
              },
            ),
          ),
          p(
            {
              "class": "text-[9px] text-slate-500 mt-1",
            },
            "Centered on the clicked tile. Uses a matching game stair where available; otherwise it uses a full block.",
          ),
        ),
        div(
          {
            "id": "roofControls",
            "class": "hidden mt-2 pt-2 border-t border-cad-border grid grid-cols-2 gap-2",
          },
          label(
            {
              "class": "text-[10px] text-slate-400",
            },
            "Width (along ridge)\n              ",
            input(
              {
                "id": "roofWidthInput",
                "type": "number",
                "min": "1",
                "max": "128",
                "value": "4",
                "class": "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1 font-mono text-slate-100",
              },
            ),
          ),
          label(
            {
              "class": "text-[10px] text-slate-400",
            },
            "Pitch (rise:run)\n              ",
            select(
              {
                "id": "roofPitchSelect",
                "class": "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1 text-slate-100",
              },
              option(
                {
                  "value": "1:1",
                },
                "1:1",
              ),
              option(
                {
                  "value": "1:2",
                },
                "1:2",
              ),
              option(
                {
                  "value": "1:3",
                },
                "1:3",
              ),
              option(
                {
                  "value": "2:3",
                },
                "2:3",
              ),
              option(
                {
                  "value": "2:1",
                },
                "2:1",
              ),
            ),
          ),
          p(
            {
              "class": "col-span-2 text-[9px] text-slate-500",
            },
            "Drag from eave to ridge. Width grows from the line along the perpendicular grid axis. Uses a matching stair where available; otherwise a full block.",
          ),
        ),
      ),
      div(
        {
          "id": "selectedShapePanel",
          "class": "hidden p-3 border-r lg:border-r-0 lg:border-b border-cad-border bg-blue-950/20 shrink-0",
        },
        div(
          {
            "class": "flex items-center justify-between mb-1.5",
          },
          span(
            {
              "id": "selectedShapeTitle",
              "class": "text-[10px] font-semibold uppercase tracking-wider text-blue-400",
            },
            "Selected Shape",
          ),
          button(
            {
              "id": "btnDeleteSelected",
              "class": "text-[10px] text-rose-400 hover:text-rose-300 font-medium",
              "type": "button",
            },
            "Delete",
          ),
        ),
        p(
          {
            "class": "text-[9px] text-slate-500 mb-1",
          },
          "Shift-click to multi-select; click a palette block or mix to apply it.",
        ),
        div(
          {
            "id": "selectedShapeInfo",
            "class": "text-xs text-slate-300 font-mono space-y-1",
          },
        ),
      ),
      div(
        {
          "class": "p-3 flex-1 min-w-[220px] lg:min-w-0 flex flex-col gap-2",
        },
        div(
          {
            "class": "flex items-center justify-between gap-1",
          },
          span(
            {
              "class": "text-[10px] font-semibold uppercase tracking-wider text-slate-400",
            },
            "Node Library ",
            span(
              {
                "id": "nodePaletteCount",
                "class": "text-slate-500",
              },
              "…",
            ),
          ),
          span(
            {
              "id": "activeNodeBadge",
              "class": "text-[10px] font-mono text-blue-400 truncate max-w-[130px]",
            },
            "default:stonebrick",
          ),
        ),
        input(
          {
            "id": "nodeSearch",
            "type": "search",
            "placeholder": "Search name or node ID…",
            "aria-label": "Search the Minetest Game node library",
            "class": "w-full bg-cad-bg border border-cad-border rounded px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-500",
          },
        ),
        div(
          {
            "id": "nodePalette",
            "class": "grid grid-cols-3 lg:grid-cols-2 gap-1.5 max-h-48 lg:max-h-none overflow-y-auto pr-0.5",
          },
        ),
        div(
          {
            "class": "mt-1 pt-2 border-t border-cad-border space-y-1.5",
          },
          label(
            {
              "class": "text-[10px] font-semibold uppercase tracking-wider text-slate-400 block",
            },
            "Custom Mod Node",
          ),
          div(
            {
              "class": "flex gap-1.5",
            },
            input(
              {
                "id": "customNodeName",
                "type": "text",
                "placeholder": "mod:node_name",
                "class": "flex-1 min-w-0 bg-cad-bg border border-cad-border rounded px-2 py-1 text-xs font-mono text-slate-200",
              },
            ),
            input(
              {
                "id": "customNodeColor",
                "type": "color",
                "value": "#8b5cf6",
                "class": "w-7 h-7 bg-cad-bg border border-cad-border rounded cursor-pointer p-0.5 shrink-0",
                "title": "Preview color",
              },
            ),
          ),
          button(
            {
              "id": "btnAddCustomNode",
              "class": "w-full py-1 text-xs font-medium rounded bg-cad-surface hover:bg-slate-700 border border-cad-border text-slate-200 transition",
              "type": "button",
            },
            "+ Add & Select Node",
          ),
        ),
        div(
          {
            "class": "mt-1 pt-2 border-t border-cad-border space-y-2",
          },
          div(
            {
              "class": "flex items-center justify-between",
            },
            span(
              {
                "class": "text-[10px] font-semibold uppercase tracking-wider text-amber-400",
              },
              "Noise Mixes",
            ),
            button(
              {
                "id": "btnNewMix",
                "class": "text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-600/20 hover:bg-amber-600/40 text-amber-300 border border-amber-500/40 transition",
                "type": "button",
              },
              "+ New",
            ),
          ),
          div(
            {
              "id": "noiseMixPalette",
              "class": "space-y-1 max-h-36 overflow-y-auto pr-0.5",
            },
          ),
          div(
            {
              "class": "flex items-center justify-between gap-1.5 pt-1 border-t border-cad-border/50",
            },
            label(
              {
                "class": "flex items-center gap-1 text-[10px] text-slate-400 cursor-pointer",
                "title": "Override all mix seeds with one global seed",
              },
              input(
                {
                  "id": "useGlobalSeed",
                  "type": "checkbox",
                  "class": "accent-amber-500 rounded",
                },
              ),
              "Global Seed",
            ),
            input(
              {
                "id": "globalSeedInput",
                "type": "number",
                "value": "1337",
                "class": "w-16 bg-cad-bg border border-cad-border rounded px-1.5 py-0.5 text-[10px] font-mono text-amber-300 disabled:opacity-40",
                "disabled": true,
              },
            ),
          ),
        ),
      ),
    );
}

function EditorArea(): HTMLElement {
  return main(
      {
        "class": "flex-1 flex flex-col md:flex-row min-w-0 min-h-0 bg-cad-bg overflow-hidden",
      },
      section(
        {
          "id": "pane2D",
          "class": "flex-1 flex flex-col min-w-0 min-h-0 border-b md:border-b-0 md:border-r border-cad-border relative",
        },
        div(
          {
            "class": "h-9 bg-cad-panel border-b border-cad-border px-2.5 flex items-center justify-between gap-2 shrink-0 text-[11px]",
          },
          div(
            {
              "class": "flex items-center gap-2 min-w-0",
            },
            label(
              {
                "class": "flex items-center gap-1 text-slate-400",
              },
              span(
                "Grid",
              ),
              select(
                {
                  "id": "gridSizeSelect",
                  "class": "bg-cad-bg border border-cad-border rounded px-1 py-0.5 text-slate-200",
                },
                option(
                  {
                    "value": "16",
                  },
                  "16×16",
                ),
                option(
                  {
                    "value": "24",
                  },
                  "24×24",
                ),
                option(
                  {
                    "value": "32",
                    "selected": true,
                  },
                  "32×32",
                ),
                option(
                  {
                    "value": "48",
                  },
                  "48×48",
                ),
                option(
                  {
                    "value": "64",
                  },
                  "64×64",
                ),
                option(
                  {
                    "value": "96",
                  },
                  "96×96",
                ),
                option(
                  {
                    "value": "128",
                  },
                  "128×128",
                ),
              ),
            ),
            label(
              {
                "class": "flex items-center gap-1 text-slate-400 cursor-pointer",
                "title": "Show lower floors dimly underneath",
              },
              input(
                {
                  "id": "toggleOnion",
                  "type": "checkbox",
                  "checked": true,
                  "class": "accent-blue-500 rounded",
                },
              ),
              span(
                {
                  "class": "hidden sm:inline",
                },
                "Onion",
              ),
            ),
            select(
              {
                "id": "onionMode",
                "class": "bg-cad-bg border border-cad-border rounded px-1 py-0.5 text-slate-300 hidden sm:block",
              },
              option(
                {
                  "value": "below",
                },
                "1 Below",
              ),
              option(
                {
                  "value": "all",
                },
                "All Below",
              ),
            ),
          ),
          div(
            {
              "class": "flex items-center gap-1 shrink-0",
            },
            button(
              {
                "id": "btnZoomOut",
                "class": "w-6 h-6 rounded bg-cad-surface border border-cad-border text-slate-300",
                "type": "button",
              },
              "−",
            ),
            span(
              {
                "id": "zoomReadout",
                "class": "w-10 text-center font-mono text-[10px] text-slate-300",
              },
              "100%",
            ),
            button(
              {
                "id": "btnZoomIn",
                "class": "w-6 h-6 rounded bg-cad-surface border border-cad-border text-slate-300",
                "type": "button",
              },
              "+",
            ),
            button(
              {
                "id": "btnResetView",
                "class": "px-1.5 h-6 rounded bg-cad-surface border border-cad-border text-slate-300 text-[10px]",
                "type": "button",
              },
              "Fit",
            ),
          ),
        ),
        div(
          {
            "class": "flex-1 relative min-h-0 overflow-hidden",
          },
          canvas(
            {
              "id": "gridCanvas",
              "class": "block w-full h-full touch-none canvas-crosshair",
            },
          ),
          div(
            {
              "class": "absolute bottom-2 left-2 flex items-center gap-2 pointer-events-none",
            },
            span(
              {
                "id": "coordReadout",
                "class": "bg-cad-panel/90 border border-cad-border px-2 py-0.5 rounded font-mono text-[10px] text-slate-300",
              },
              "X: 0, Z: 0",
            ),
            span(
              {
                "id": "dimReadout",
                "class": "font-mono text-[10px] text-amber-300 bg-cad-panel/90 border border-cad-border px-2 py-0.5 rounded empty:hidden",
              },
            ),
          ),
        ),
      ),
      section(
        {
          "id": "pane3D",
          "class": "hidden flex-1 flex flex-col min-w-0 min-h-0 relative",
        },
        div(
          {
            "class": "h-9 bg-cad-panel border-b border-cad-border px-2.5 flex items-center justify-between gap-2 shrink-0 text-[11px]",
          },
          div(
            {
              "class": "flex items-center gap-1.5",
            },
            span(
              {
                "class": "text-slate-400 font-medium",
              },
              "3D Voxel Preview",
            ),
            span(
              {
                "id": "voxelCountBadge",
                "class": "font-mono text-[10px] text-blue-400 bg-blue-950/50 border border-blue-800/50 px-1.5 py-0.5 rounded",
              },
              "0 blocks",
            ),
            span(
              {
                "id": "faceCountBadge",
                "class": "font-mono text-[10px] text-slate-500",
              },
            ),
          ),
          div(
            {
              "class": "flex items-center gap-1",
            },
            button(
              {
                "data-angle": "iso",
                "class": "angle-btn",
                "type": "button",
              },
              "Iso",
            ),
            button(
              {
                "data-angle": "front",
                "class": "angle-btn",
                "type": "button",
              },
              "Front",
            ),
            button(
              {
                "data-angle": "east",
                "class": "angle-btn",
                "type": "button",
              },
              "Side",
            ),
            button(
              {
                "data-angle": "top",
                "class": "angle-btn",
                "type": "button",
              },
              "Top",
            ),
          ),
        ),
        div(
          {
            "class": "flex-1 relative min-h-0 overflow-hidden",
          },
          canvas(
            {
              "id": "preview3DCanvas",
              "class": "block w-full h-full touch-none canvas-grab",
            },
          ),
          div(
            {
              "class": "absolute bottom-2 right-2 text-[10px] text-slate-400 bg-cad-panel/80 border border-cad-border px-2 py-0.5 rounded pointer-events-none",
            },
            "Drag to rotate · Scroll to zoom",
          ),
        ),
      ),
    );
}

function InspectorSidebar(): HTMLElement {
  return aside(
      {
        "class": "w-full lg:w-72 bg-cad-panel border-t lg:border-t-0 lg:border-l border-cad-border flex flex-col shrink-0 max-h-[38vh] lg:max-h-none",
      },
      div(
        {
          "class": "flex border-b border-cad-border shrink-0",
        },
        button(
          {
            "id": "tabBtnLayers",
            "class": "flex-1 py-2 text-xs font-semibold border-b-2 border-blue-500 text-blue-400 bg-cad-surface/40",
            "type": "button",
          },
          "Layers",
        ),
        button(
          {
            "id": "tabBtnLua",
            "class": "flex-1 py-2 text-xs font-semibold border-b-2 border-transparent text-slate-400",
            "type": "button",
          },
          "Lua Code",
        ),
      ),
      div(
        {
          "id": "tabContentLayers",
          "class": "flex-1 flex flex-col min-h-0 overflow-hidden",
        },
        div(
          {
            "class": "p-2.5 border-b border-cad-border flex items-center justify-between gap-1.5 shrink-0",
          },
          span(
            {
              "class": "text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate",
            },
            "Floors & Elevation",
          ),
          div(
            {
              "class": "flex items-center gap-1 shrink-0",
            },
            button(
              {
                "id": "btnAddGroup",
                "class": "px-2 py-1 text-[11px] font-medium rounded bg-cad-surface border border-cad-border text-amber-300",
                "type": "button",
              },
              "+ Group",
            ),
            button(
              {
                "id": "btnAddLayer",
                "class": "px-2 py-1 text-[11px] font-medium rounded bg-blue-600 text-white",
                "type": "button",
              },
              "+ Add Floor",
            ),
            button(
              {
                "id": "btnZeroBuildY",
                "class": "px-1.5 py-1 text-[10px] font-medium rounded bg-cad-surface border border-cad-border text-cyan-300 hover:border-cyan-600",
                "title": "Shift every floor upward until the lowest elevation is Y 0; does nothing if the build is already nonnegative",
                "type": "button",
              },
              "Zero Y",
            ),
          ),
        ),
        div(
          {
            "id": "layersList",
            "class": "flex-1 overflow-y-auto p-2 space-y-1.5",
          },
        ),
      ),
      div(
        {
          "id": "tabContentLua",
          "class": "hidden flex-1 flex-col min-h-0 overflow-hidden",
        },
        div(
          {
            "class": "p-2.5 border-b border-cad-border space-y-2 shrink-0 text-[11px]",
          },
          div(
            {
              "class": "flex items-center gap-2",
            },
            label(
              {
                "class": "text-slate-400 shrink-0",
              },
              "Method",
            ),
            select(
              {
                "id": "luaMethodSelect",
                "class": "flex-1 bg-cad-bg border border-cad-border rounded px-1.5 py-1 text-slate-200",
              },
              option(
                {
                  "value": "set_node",
                },
                "minetest.set_node",
              ),
              option(
                {
                  "value": "voxelmanip",
                },
                "VoxelManip (Fast)",
              ),
            ),
          ),
          div(
            {
              "class": "flex items-center justify-between gap-2",
            },
            label(
              {
                "class": "flex items-center gap-1.5 text-slate-300 cursor-pointer",
              },
              input(
                {
                  "id": "luaIncludeChatCmd",
                  "type": "checkbox",
                  "checked": true,
                  "class": "accent-blue-500 rounded",
                },
              ),
              span(
                "Chat cmd:",
              ),
            ),
            input(
              {
                "id": "luaCmdName",
                "type": "text",
                "value": "build_plan",
                "class": "flex-1 min-w-0 bg-cad-bg border border-cad-border rounded px-1.5 py-0.5 font-mono text-[11px] text-blue-300",
              },
            ),
          ),
          div(
            {
              "class": "flex gap-1.5",
            },
            button(
              {
                "id": "btnCopyLua",
                "class": "flex-1 py-1.5 rounded bg-blue-600 text-white font-medium",
                "type": "button",
              },
              "Copy Lua",
            ),
            button(
              {
                "id": "btnDownloadLua",
                "class": "flex-1 py-1.5 rounded bg-cad-surface border border-cad-border text-slate-200 font-medium",
                "type": "button",
              },
              "Download .lua",
            ),
          ),
        ),
        div(
          {
            "class": "flex-1 overflow-auto bg-[#090d13] p-2.5",
          },
          pre(
            {
              "id": "luaCodeOutput",
              "class": "font-mono text-[10px] leading-relaxed text-slate-300 whitespace-pre select-text",
            },
          ),
        ),
      ),
    );
}

function AppWorkspace(): HTMLElement {
  return div(
      {
        "class": "flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden",
      },
      ToolSidebar(),
      EditorArea(),
      InspectorSidebar(),
    );
}

function RunModal(): HTMLElement {
  return div(
    { id: "runModal", class: "hidden fixed inset-0 bg-black/75 backdrop-blur-sm z-40 flex items-center justify-center p-4" },
    div(
      { class: "bg-cad-panel border border-cad-border rounded-xl shadow-2xl w-full max-w-lg flex flex-col max-h-[90vh] overflow-hidden" },
      div(
        { class: "px-4 py-3 border-b border-cad-border flex items-center justify-between" },
        div({}, h2({ class: "text-sm font-semibold text-slate-100" }, "Run in Luanti"), p({ class: "text-[10px] text-slate-400 mt-0.5" }, "Sends this plan to the connected world through the local bridge.")),
        button({ id: "btnCloseRunModal", class: "text-slate-400 p-1", "aria-label": "Close", type: "button" }, "×"),
      ),
      div(
        { class: "p-4 space-y-3 text-xs overflow-y-auto" },
        div({ class: "rounded-md border border-amber-500/40 bg-amber-950/20 p-2.5 text-amber-100" }, strong({}, "World changes:"), " planned blocks are placed at the origin below; planned ", code({}, "air"), " cells clear existing nodes. Protected areas are refused. This does not clear the whole plan-sized volume."),
        div({ id: "runBridgeStatus", role: "status", class: "text-slate-300" }, "Checking local bridge…"),
        div({ class: "grid grid-cols-3 gap-2" },
          label({ class: "text-slate-400" }, "Origin X", input({ id: "runOriginX", type: "number", value: "0", step: "1", class: "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1.5 font-mono text-slate-100" })),
          label({ class: "text-slate-400" }, "Origin Y", input({ id: "runOriginY", type: "number", value: "0", step: "1", class: "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1.5 font-mono text-slate-100" })),
          label({ class: "text-slate-400" }, "Origin Z", input({ id: "runOriginZ", type: "number", value: "0", step: "1", class: "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1.5 font-mono text-slate-100" })),
        ),
        label({ class: "block text-slate-400" }, "Bridge token", input({ id: "runBridgeToken", type: "password", autocomplete: "off", spellcheck: "false", placeholder: "Paste the token shown in the server terminal", class: "block w-full mt-1 bg-cad-bg border border-cad-border rounded px-2 py-1.5 font-mono text-slate-100" })),
        p({ class: "text-[10px] leading-relaxed text-slate-500" }, "The plan limit is 2,000,000 final blocks (3,000,000 planned placements); it uploads in 8,000-block chunks. Token is not saved by the app. Install and enable ", code({}, "companion_mod"), " in the target world, and allow HTTP for that mod."),
        div({ class: "flex justify-end gap-2 pt-1" }, button({ id: "btnCancelRun", class: "px-3 py-1.5 rounded bg-cad-surface border border-cad-border text-slate-200", type: "button" }, "Cancel"), button({ id: "btnConfirmRun", class: "px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 border border-emerald-500/50 text-white font-semibold", type: "button" }, "Send build")),
      ),
    ),
  );
}

function ToastRegion(): HTMLElement {
  return div({ id: "toast", role: "status", class: "fixed bottom-4 left-1/2 -translate-x-1/2 bg-slate-800 border border-slate-600 text-slate-100 text-xs font-medium px-4 py-2 rounded-lg shadow-xl opacity-0 pointer-events-none transition-opacity duration-200 z-50" }, "Ready");
}

function MixModal(): HTMLElement {
  return div(
    { id: "mixModal", class: "hidden fixed inset-0 bg-black/70 backdrop-blur-sm z-40 flex items-center justify-center p-4" },
    div(
      { class: "bg-cad-panel border border-cad-border rounded-xl shadow-2xl w-full max-w-md flex flex-col max-h-[90vh] overflow-hidden" },
      div({ class: "px-4 py-3 border-b border-cad-border flex items-center justify-between" },
        div({ class: "flex items-center gap-2" }, span({ class: "w-2.5 h-2.5 rounded-full bg-amber-400" }), h2({ class: "text-sm font-semibold text-slate-100" }, "Noise Mix Editor")),
        button({ id: "btnCloseMixModal", class: "text-slate-400 p-1", type: "button" }, "×")),
      div({ class: "p-4 space-y-3 overflow-y-auto text-xs" },
        div({}, label({ class: "text-[10px] font-semibold uppercase tracking-wider text-slate-400 block mb-1" }, "Mix Name"), input({ id: "mixNameInput", type: "text", class: "w-full bg-cad-bg border border-cad-border rounded px-2.5 py-1.5 text-slate-100", placeholder: "Weathered Stone Mix" })),
        div({ class: "grid grid-cols-2 gap-2.5" },
          div({}, label({ class: "text-[10px] font-semibold uppercase tracking-wider text-slate-400 block mb-1" }, "Seed"), div({ class: "flex gap-1" }, input({ id: "mixSeedInput", type: "number", class: "w-full bg-cad-bg border border-cad-border rounded px-2 py-1 font-mono text-amber-300", value: "4219" }), button({ id: "btnRandomizeSeed", class: "px-2 py-1 rounded bg-cad-surface border border-cad-border", title: "Randomize seed", type: "button" }, "🎲"))),
          div({}, label({ class: "text-[10px] font-semibold uppercase tracking-wider text-slate-400 block mb-1" }, "Noise Type"), select({ id: "mixTypeSelect", class: "w-full bg-cad-bg border border-cad-border rounded px-2 py-1 text-slate-200" }, option({ value: "value3d" }, "3D Value Noise (Smooth)"), option({ value: "hash" }, "Hash Noise (Per-block)")))),
        div({ id: "mixScaleRow" }, div({ class: "flex items-center justify-between mb-1" }, label({ class: "text-[10px] font-semibold uppercase tracking-wider text-slate-400" }, "Noise Scale / Frequency"), span({ id: "mixScaleReadout", class: "font-mono text-amber-300 text-[11px]" }, "0.25")), input({ id: "mixScaleInput", type: "range", min: "0.05", max: "1.0", step: "0.01", value: "0.25", class: "w-full accent-amber-500" }), div({ class: "flex justify-between text-[10px] text-slate-500" }, span({}, "0.05 (Clumped)"), span({}, "1.0 (Speckled)"))),
        div({}, div({ class: "flex items-center justify-between mb-1.5" }, label({ class: "text-[10px] font-semibold uppercase tracking-wider text-slate-400" }, "Weighted Block Palette"), button({ id: "btnAddMixEntry", class: "text-[10px] font-medium px-2 py-0.5 rounded bg-cad-surface border border-cad-border text-blue-300", type: "button" }, "+ Add Block")), div({ id: "mixProbBar", class: "h-2.5 w-full rounded overflow-hidden flex bg-cad-bg border border-cad-border mb-2" }), div({ id: "mixEntriesList", class: "space-y-1.5" })),
      ),
      div({ class: "px-4 py-3 border-t border-cad-border flex items-center justify-between gap-2 bg-cad-bg/50" }, button({ id: "btnDeleteMix", class: "px-2.5 py-1.5 text-xs font-medium rounded-md text-rose-400", type: "button" }, "Delete Mix"), div({ class: "flex gap-2" }, button({ id: "btnCancelMix", class: "px-3 py-1.5 text-xs font-medium rounded-md bg-cad-surface border border-cad-border text-slate-300", type: "button" }, "Cancel"), button({ id: "btnSaveMix", class: "px-3.5 py-1.5 text-xs font-semibold rounded-md bg-amber-600 text-white", type: "button" }, "Save & Select"))),
    ),
  );
}

export function createAppShell(events: UIEventMap): HTMLElement[] {
  uiEventMap = events;
  return [AppHeader(), AppWorkspace(), RunModal(), ToastRegion(), MixModal()];
}
