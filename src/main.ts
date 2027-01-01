import van from "vanjs-core";
import { createBuiltinToolRegistry, type BaseTool, type Facing, type GridPoint, type ToolAction, type ToolLifecycleContext, type ToolSettings, type ToolShape } from "./tools.js";
import { createRenderer, type RendererHandle } from "./renderer3d.js";
import type { EditorState, NodeDefinition, NoiseMix } from "./model.js";
import { mountAppUI } from "./ui.js";
import { getShapeCells as resolveShapeCells, nodeForCellRole, roofRunLua } from "./geometry.js";
import type { UIEventMap } from "./ui-shell.js";


const $ = (id: string): any => document.getElementById(id);
const toolRegistry = createBuiltinToolRegistry();
const activeTool = van.state("rect-filled");
const vanElement = (tagName: string, props: Record<string, any> = {}): any => {
  const factory = (van.tags as any)[tagName];
  const buttonType = tagName === "button" && !("type" in props) ? { type: "button" } : {};
  return factory({ ...buttonType, ...props });
};
const vanOption = (value: string, label: string): HTMLOptionElement => van.tags.option({ value }, label);
const KEY = "luanti_architect_project_v1";
const FALLBACK_NODE_LIBRARY: NodeDefinition[] = [
  {name:"default:stonebrick",label:"Stone Brick",color:"#78828c"},
  {name:"air",label:"Air (Carve)",color:"#1e293b"},
];
const GAME_NODE_LIBRARY: NodeDefinition[] = Array.isArray(window.LUANTI_NODE_LIBRARY) && window.LUANTI_NODE_LIBRARY.length ? window.LUANTI_NODE_LIBRARY : FALLBACK_NODE_LIBRARY;
const DEFAULT_NODES = [...GAME_NODE_LIBRARY,{name:"skip",label:"Skip (No-op)",color:"#334155"}];
const STAIR_VARIANTS = window.LUANTI_STAIR_VARIANTS || {
  "default:stonebrick":"stairs:stair_stonebrick", "default:cobble":"stairs:stair_cobble",
  "default:stone":"stairs:stair_stone", "default:mossycobble":"stairs:stair_mossycobble",
  "default:wood":"stairs:stair_wood", "default:pine_wood":"stairs:stair_pine_wood",
  "default:brick":"stairs:stair_brick", "default:sandstone":"stairs:stair_sandstone",
};
const SAPLING_GROWTH_FUNCTIONS = {
  "default:sapling":"grow_new_apple_tree",
  "default:junglesapling":"grow_new_jungle_tree",
  "default:pine_sapling":"grow_new_pine_tree",
  "default:acacia_sapling":"grow_new_acacia_tree",
};
function requiredSaplingGrowers(): string[]{
  const required=new Set<string>(),mixes=new Map(state.mixes.map(mix=>[mix.id,mix]));
  const add=node=>{if(SAPLING_GROWTH_FUNCTIONS[node])required.add(node);};
  for(const layer of state.layers){if(layer.visible===false)continue;for(const shape of layer.shapes||[]){
    if(shape.node?.startsWith("mix:")){const mix=mixes.get(shape.node.slice(4));for(const entry of mix?.entries||[])add(entry.node);}
    else add(shape.node);
  }}
  return [...required];
}
function isStairNode(node){return typeof node==="string"&&/(^|:)stair_/.test(node);}
function stairsNodeFor(node){if(typeof node!=="string"||node.startsWith("mix:")||isStairNode(node))return node;return STAIR_VARIANTS[node]||node;}
const FULL_BLOCK_VARIANTS = Object.fromEntries(Object.entries(STAIR_VARIANTS).map(([base, stair]) => [stair, base]));
function resolveShapeBlock(ref,x,y,z,isStair){const resolved=resolveNode(ref,x,y,z),node=nodeForCellRole(resolved.node,isStair,STAIR_VARIANTS,FULL_BLOCK_VARIANTS);return node===resolved.node?resolved:{...resolved,node};}
function normalizeFacing(facing){return ["+x","-x","+z","-z"].includes(facing)?facing:state.stepFacing;}
const state: EditorState = {
  gridSize: 32, tool: "rect-filled", activeNode: "default:stonebrick",
  stepFacing: "+x" as Facing, stepWidth: 1, roofWidth: 4, roofRise: 1, roofRun: 1,
  nodes: [...DEFAULT_NODES], mixes: [], useGlobalSeed: false, globalSeed: 1337,
  onionSkin: true, onionMode: "below", viewMode: "2d", luaMethod: "set_node",
  luaIncludeCmd: true, luaCmdName: "build_plan", layers: [], groups: [],
  activeLayerId: null, selectedShapeId: null, selectedShapeIds: [],
};
const cam2D = { zoom: 1, panX: 0, panY: 0 };
const cam3D = { yaw: Math.PI / 4, pitch: 0.58, zoom: 1, drag: false, moved: false, downX: 0, downY: 0, lastX: 0, lastY: 0 };
mountAppUI(createUIEvents());
const gridCanvas = $("gridCanvas"), ctx2D = gridCanvas.getContext("2d");
const preview3DCanvas = $("preview3DCanvas");
let renderer3D: RendererHandle | null = null, mixDraft = null, toastTimer = 0, seq = 1;
let interaction = { mode: null, startX: 0, startZ: 0, currX: 0, currZ: 0, panX: 0, panY: 0, moveOrig: null, space: false };
let activeToolGesture: { tool: BaseTool; start: GridPoint; current: GridPoint } | null = null;
let toolPreview: ToolShape | null = null;
const id = (prefix = "id") => `${prefix}_${Date.now().toString(36)}_${seq++}`;
const activeLayer = () => state.layers.find((l) => l.id === state.activeLayerId) || state.layers[0] || null;
function selectionIds(){const layer=activeLayer(),available=new Set(layer?.shapes.map(s=>s.id)||[]),ids=state.selectedShapeIds?.length?state.selectedShapeIds:(state.selectedShapeId?[state.selectedShapeId]:[]);return ids.filter(id=>available.has(id));}
function setShapeSelection(ids=[],primary=null){const layer=activeLayer(),available=new Set(layer?.shapes.map(s=>s.id)||[]);state.selectedShapeIds=[...new Set(ids)].filter(id=>available.has(id));state.selectedShapeId=primary&&state.selectedShapeIds.includes(primary)?primary:(state.selectedShapeIds.at(-1)||null);}
function selectedShapes(){const ids=new Set(selectionIds());return activeLayer()?.shapes.filter(s=>ids.has(s.id))||[];}
const getNodeColor = (name) => state.nodes.find((n) => n.name === name)?.color || "#8b5cf6";
function safePaletteColor(value: unknown): string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value.trim()) ? value.trim() : "#718096";
}
const mixById = (mixId) => state.mixes.find((mix) => mix.id === mixId) || null;
const mixFromRef = (ref) => typeof ref === "string" && ref.startsWith("mix:") ? mixById(ref.slice(4)) : null;
function toast(message, ms = 2200) {
  const node = $("toast"); node.textContent = message;
  node.classList.remove("opacity-0"); node.classList.add("opacity-100");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { node.classList.remove("opacity-100"); node.classList.add("opacity-0"); }, ms);
}
function hash3(x, y, z, seed) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647) + Math.imul(seed | 0, 1274126177)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const smooth = (t) => t * t * (3 - 2 * t);
function noise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
  const h = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz, seed) / 4294967296;
  const lerp = (a, b, t) => a + (b - a) * t;
  const x00 = lerp(h(0,0,0), h(1,0,0), xf), x10 = lerp(h(0,1,0), h(1,1,0), xf);
  const x01 = lerp(h(0,0,1), h(1,0,1), xf), x11 = lerp(h(0,1,1), h(1,1,1), xf);
  return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
}
function resolveMixBlock(mix, x, y, z) {
  if (!mix?.entries?.length) return { node: "default:stonebrick", color: getNodeColor("default:stonebrick") };
  const seed = state.useGlobalSeed ? state.globalSeed | 0 : mix.seed | 0;
  const t = mix.type === "hash" ? hash3(x, y, z, seed) / 4294967296 : noise3(x * mix.scale, y * mix.scale, z * mix.scale, seed);
  const total = mix.entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0);
  if (total <= 0) return mix.entries[0];
  let target = t * total;
  for (const entry of mix.entries) { target -= Math.max(0, Number(entry.weight) || 0); if (target <= 0) return entry; }
  return mix.entries.at(-1);
}
function resolveNode(ref, x, y, z) {
  const mix = mixFromRef(ref);
  if (mix) return resolveMixBlock(mix, x, y, z);
  return { node: ref, color: getNodeColor(ref) };
}
function getShapeCells(shape){return resolveShapeCells(shape,state.stepFacing);}
function isSlopeShape(shape){return shape.type==="stairs"||shape.type==="step"||shape.type==="roof";}
function slopeMaxOffset(shape){if(shape.type==="stairs")return Math.max(Math.abs((Number(shape.x2)||0)-(Number(shape.x1)||0)),Math.abs((Number(shape.z2)||0)-(Number(shape.z1)||0)));if(shape.type==="roof"){const dx=(Number(shape.x2)||0)-(Number(shape.x1)||0),dz=(Number(shape.z2)||0)-(Number(shape.z1)||0),steps=Math.max(Math.abs(dx),Math.abs(dz)),rise=Math.max(1,Math.min(2,Math.round(Number(shape.rise)||1))),run=Math.max(1,Math.min(3,Math.round(Number(shape.run)||1)));return Math.floor(steps*rise/run);}return 0;}
function projectNodesForSnapshot(){const defaults=new Map(DEFAULT_NODES.map(node=>[node.name,node]));return state.nodes.filter(node=>{const base=defaults.get(node.name);return !base||node.label!==base.label||node.color!==base.color||Boolean(node.internal)!==Boolean(base.internal);});}
function snapshot() { return JSON.stringify({ gridSize: state.gridSize, nodes: projectNodesForSnapshot(), mixes: state.mixes, useGlobalSeed: state.useGlobalSeed, globalSeed: state.globalSeed, layers: state.layers, groups: state.groups, activeLayerId: state.activeLayerId, luaMethod: state.luaMethod, luaIncludeCmd: state.luaIncludeCmd, luaCmdName: state.luaCmdName, stepFacing: state.stepFacing, stepWidth: state.stepWidth, roofWidth: state.roofWidth, roofRise: state.roofRise, roofRun: state.roofRun }); }
const undoStack = [];
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 50) undoStack.shift(); $("btnUndo").disabled = false; }
function saveToStorage() { try { localStorage.setItem(KEY, snapshot()); } catch { toast("Storage is full; export your project JSON."); } }
function loadSnapshot(json) {
  const d = JSON.parse(json);
  if (!Array.isArray(d.layers) || !d.layers.length) throw Error("Project needs at least one floor.");
  const allowed = [16,24,32,48,64,96,128];
  state.gridSize = allowed.includes(Number(d.gridSize)) ? Number(d.gridSize) : 32;
  state.stepFacing = ["+x", "-x", "+z", "-z"].includes(d.stepFacing) ? d.stepFacing : "+x";
  state.stepWidth = Math.max(1, Math.min(128, Math.round(Number(d.stepWidth) || 1)));
  state.roofWidth = Math.max(1, Math.min(128, Math.round(Number(d.roofWidth) || 4)));
  state.roofRise = Math.max(1, Math.min(2, Math.round(Number(d.roofRise) || 1)));
  state.roofRun = Math.max(1, Math.min(3, Math.round(Number(d.roofRun) || 1)));
  const projectNodes = Array.isArray(d.nodes) ? d.nodes : [];
  state.nodes = [...new Map([...DEFAULT_NODES, ...projectNodes].map((node) => [node.name, node])).values()];
  state.mixes = Array.isArray(d.mixes) ? d.mixes : [];
  state.useGlobalSeed = Boolean(d.useGlobalSeed); state.globalSeed = Number.isFinite(d.globalSeed) ? d.globalSeed : 1337;
  state.layers = d.layers.map((l) => ({ ...l, startY: Number(l.startY)||0, height: Math.max(1, Math.min(2048, Number(l.height)||1)), visible: l.visible !== false, shapes: Array.isArray(l.shapes) ? l.shapes : [] }));
  state.groups = Array.isArray(d.groups) ? d.groups : [];
  state.activeLayerId = state.layers.some((l) => l.id === d.activeLayerId) ? d.activeLayerId : state.layers[0].id;
  state.selectedShapeId=null;state.selectedShapeIds=[];
  state.luaMethod = d.luaMethod === "voxelmanip" ? "voxelmanip" : "set_node";
  state.luaIncludeCmd = d.luaIncludeCmd !== false; state.luaCmdName = d.luaCmdName || "build_plan";
  $("gridSizeSelect").value = state.gridSize;
  $("useGlobalSeed").checked = state.useGlobalSeed; $("globalSeedInput").value = state.globalSeed; $("globalSeedInput").disabled = !state.useGlobalSeed;
  $("luaMethodSelect").value = state.luaMethod; $("luaIncludeChatCmd").checked = state.luaIncludeCmd; $("luaCmdName").value = state.luaCmdName;
}
function loadFromStorage() { try { const raw = localStorage.getItem(KEY); if (!raw) return false; loadSnapshot(raw); return true; } catch { return false; } }
function createBlankProject() { state.layers = [{ id:id("layer"), name:"Floor 1", startY:0, height:1, visible:true, shapes:[] }]; state.groups=[]; state.activeLayerId=state.layers[0].id; state.selectedShapeId=null; state.selectedShapeIds=[]; }
function loadExampleTower() {
  if(state.layers.length) pushUndo();
  const weathered: NoiseMix = { id:"weathered_stone", name:"Weathered Stone Mix", seed:4219, scale:.28, type:"value3d", entries:[{node:"default:stonebrick",weight:50,color:getNodeColor("default:stonebrick")},{node:"default:cobble",weight:30,color:getNodeColor("default:cobble")},{node:"default:mossycobble",weight:20,color:getNodeColor("default:mossycobble")}] };
  state.gridSize=32; $("gridSizeSelect").value=32; state.mixes=[weathered];
  const shape=(type,props)=>({id:id("s"),type,node:"mix:weathered_stone",...props});
  state.layers=[
    {id:id("layer"),name:"Base Courtyard",startY:0,height:1,visible:true,shapes:[shape("rect",{hollow:false,x1:8,z1:8,x2:24,z2:24,node:"default:cobble"}),shape("rect",{hollow:true,x1:8,z1:8,x2:24,z2:24,node:"default:mossycobble"}),shape("circle",{hollow:false,cx:16,cz:16,r:6})]},
    {id:id("layer"),name:"Courtyard Walls",startY:1,height:3,visible:true,shapes:[shape("rect",{hollow:true,x1:8,z1:8,x2:24,z2:24}),shape("rect",{hollow:false,x1:15,z1:24,x2:17,z2:24,node:"air"}),shape("circle",{hollow:true,cx:16,cz:16,r:6})]},
    {id:id("layer"),name:"Tower Shaft",startY:4,height:6,visible:true,shapes:[shape("circle",{hollow:true,cx:16,cz:16,r:5}),shape("rect",{hollow:false,x1:16,z1:11,x2:16,z2:11,node:"default:glass"}),shape("rect",{hollow:false,x1:16,z1:21,x2:16,z2:21,node:"default:glass"})]},
    {id:id("layer"),name:"Wood Deck",startY:10,height:1,visible:true,shapes:[shape("circle",{hollow:false,cx:16,cz:16,r:6,node:"default:wood"})]},
    {id:id("layer"),name:"Battlements",startY:11,height:2,visible:true,shapes:[shape("circle",{hollow:true,cx:16,cz:16,r:6}),shape("rect",{hollow:false,x1:15,z1:10,x2:17,z2:10,node:"air"}),shape("rect",{hollow:false,x1:15,z1:22,x2:17,z2:22,node:"air"})]},
  ];
  state.activeLayerId=state.layers[2].id; state.activeNode="mix:weathered_stone"; state.selectedShapeId=null; state.selectedShapeIds=[];
  cam2D.zoom=1; cam2D.panX=0; cam2D.panY=0; saveToStorage(); renderAll(); toast("Loaded the multi-floor Watchtower example");
}
function undo() { if (!undoStack.length) return; const s=undoStack.pop(); loadSnapshot(s); $("btnUndo").disabled=!undoStack.length; saveToStorage(); renderAll(); toast("Undid last action"); }

function getCellSize() { const r=gridCanvas.getBoundingClientRect(); return Math.max(2, (Math.min(r.width,r.height)-40)/state.gridSize*cam2D.zoom); }
function gridToScreen(x,z) { const r=gridCanvas.getBoundingClientRect(), c=getCellSize(), t=state.gridSize*c; return {x:(r.width-t)/2+cam2D.panX+x*c,y:(r.height-t)/2+cam2D.panY+z*c,c}; }
function screenToGrid(x,y) { const r=gridCanvas.getBoundingClientRect(), c=getCellSize(), t=state.gridSize*c; return {x:Math.floor((x-(r.width-t)/2-cam2D.panX)/c),z:Math.floor((y-(r.height-t)/2-cam2D.panY)/c)}; }
function drawOneShape(shape, alpha=1, selected=false, ghost=false, y=0) {
  const cells=getShapeCells(shape); ctx2D.save(); ctx2D.globalAlpha=alpha;
  for (const [x,z,yOffset,,isStair] of cells) {
    if(shape.type==="roof"&&isStair===false)continue;
    if (x<0||z<0||x>=state.gridSize||z>=state.gridSize) continue;
    const p=gridToScreen(x,z), resolved=resolveShapeBlock(shape.node,x,y+(Number(yOffset)||0),z,isStair), color=resolved.node==="air"?"#0b0e14":resolved.color;
    if (resolved.node==="skip") { ctx2D.strokeStyle="rgba(148,163,184,.4)"; ctx2D.strokeRect(p.x+1,p.y+1,p.c-2,p.c-2); }
    else { ctx2D.fillStyle=color; ctx2D.fillRect(p.x+.5,p.y+.5,p.c-1,p.c-1); }
    if (resolved.node==="air") { ctx2D.strokeStyle="rgba(244,63,94,.6)"; ctx2D.beginPath();ctx2D.moveTo(p.x+2,p.y+2);ctx2D.lineTo(p.x+p.c-2,p.y+p.c-2);ctx2D.moveTo(p.x+p.c-2,p.y+2);ctx2D.lineTo(p.x+2,p.y+p.c-2);ctx2D.stroke(); }
    if (selected||ghost) { ctx2D.strokeStyle=selected?"#38bdf8":"#facc15";ctx2D.lineWidth=selected?2:1;ctx2D.strokeRect(p.x+1,p.y+1,p.c-2,p.c-2); }
  }
  ctx2D.restore();
}
function draw2D() {
  const r=gridCanvas.getBoundingClientRect(); if(!r.width||!r.height) return;
  const dpr=Math.min(window.devicePixelRatio||1,2); gridCanvas.width=Math.round(r.width*dpr);gridCanvas.height=Math.round(r.height*dpr);ctx2D.setTransform(dpr,0,0,dpr,0,0);
  ctx2D.fillStyle="#0d1118";ctx2D.fillRect(0,0,r.width,r.height);
  const c=getCellSize(), origin=gridToScreen(0,0), total=state.gridSize*c;
  ctx2D.fillStyle="#131924";ctx2D.fillRect(origin.x,origin.y,total,total);
  const activeIndex=state.layers.findIndex(l=>l.id===state.activeLayerId);
  if(state.onionSkin&&activeIndex>0){const from=state.onionMode==="all"?0:activeIndex-1;for(let i=from;i<activeIndex;i++){const l=state.layers[i];if(l.visible)for(const s of l.shapes)drawOneShape(s,.22,false,false,Math.round(l.startY));}}
  const layer=activeLayer(), selected=new Set(selectionIds()); if(layer?.visible) for(const s of layer.shapes) drawOneShape(s,.96,selected.has(s.id),false,Math.round(layer.startY));
  if(toolPreview)drawOneShape(toolPreview,.55,false,true,Math.round(layer?.startY||0));
  ctx2D.lineWidth=1;
  for(let i=0;i<=state.gridSize;i++){ctx2D.strokeStyle=i%4===0?"rgba(100,116,139,.28)":"rgba(51,65,85,.28)";const x=origin.x+i*c,z=origin.y+i*c;ctx2D.beginPath();ctx2D.moveTo(x,origin.y);ctx2D.lineTo(x,origin.y+total);ctx2D.moveTo(origin.x,z);ctx2D.lineTo(origin.x+total,z);ctx2D.stroke();}
  ctx2D.strokeStyle="#3b82f6";ctx2D.lineWidth=1.5;ctx2D.strokeRect(origin.x,origin.y,total,total);
}
function toolSettings(): ToolSettings {
  return {
    activeNode: state.activeNode,
    stepFacing: state.stepFacing,
    stepWidth: state.stepWidth,
    roofWidth: state.roofWidth,
    roofRise: state.roofRise,
    roofRun: state.roofRun,
    stairsNodeFor,
  };
}
function lifecycleContext(start: GridPoint, point: GridPoint, hitShapeId: string | null = null, additive = false): ToolLifecycleContext {
  return { settings: toolSettings(), start, point, hitShapeId, additive };
}
function shapeAt(point: GridPoint) {
  const layer = activeLayer();
  return layer ? [...layer.shapes].reverse().find(shape => getShapeCells(shape).some(([x,z]) => x === point.x && z === point.z)) || null : null;
}
function applyToolAction(action: ToolAction, point: GridPoint): void {
  if (action.type === "preview") { toolPreview = action.shape; return; }
  if (action.type === "commit") {
    const layer = activeLayer();
    if (!layer) return;
    const committedShape = { ...action.shape, id: id("s") };
    pushUndo(); layer.shapes.push(committedShape); setShapeSelection([committedShape.id], committedShape.id);
    toolPreview = null; changed();
    if (state.tool === "step") toast(`Placed ${state.stepWidth}-wide step facing ${state.stepFacing}`);
    return;
  }
  if (action.type === "erase") {
    const layer = activeLayer(), target = layer?.shapes.find(shape => shape.id === action.shapeId);
    if (!layer || !target) return;
    pushUndo(); layer.shapes = layer.shapes.filter(shape => shape !== target); changed();
    return;
  }
  if (action.type === "select") {
    const layer = activeLayer(), hit = layer?.shapes.find(shape => shape.id === action.shapeId) || null;
    const ids = selectionIds();
    if (action.additive && hit) {
      const next = ids.includes(hit.id) ? ids.filter(shapeId => shapeId !== hit.id) : [...ids, hit.id];
      setShapeSelection(next, next.includes(hit.id) ? hit.id : next.at(-1));
    } else if (!action.additive) setShapeSelection(hit ? [hit.id] : [], hit?.id);
    if (hit && selectionIds().includes(hit.id)) {
      interaction.mode = "move"; interaction.startX = point.x; interaction.startZ = point.z;
      interaction.moveOrig = selectedShapes().map(shape => ({ id: shape.id, shape: structuredClone(shape) })); pushUndo();
    } else interaction.mode = null;
    renderSelectedInspector(); draw2D();
  }
}
function updateToolReadout(shape: ToolShape | null, x: number, z: number): void {
  if (shape?.type === "rect") $("dimReadout").textContent = `${Math.abs(x-interaction.startX)+1}×${Math.abs(z-interaction.startZ)+1}`;
  else if (shape?.type === "stairs") $("dimReadout").textContent = `${getShapeCells(shape).length} steps · auto-facing`;
  else if (shape?.type === "roof") $("dimReadout").textContent = `Roof ${shape.width} wide · pitch ${shape.rise}:${shape.run} · ${getShapeCells(shape).length} blocks`;
}
function draw3D() { if(renderer3D) renderer3D.render(cam3D); }

function renderPalette() {
  const root=$("nodePalette"),query=$("nodeSearch").value.trim().toLowerCase();root.replaceChildren();
  const matches=state.nodes.filter(node=>!query||node.name.toLowerCase().includes(query)||(node.label||"").toLowerCase().includes(query));
  $("nodePaletteCount").textContent=`${matches.length}/${state.nodes.length}`;
  const items=matches.map((node)=>{
    const button=vanElement("button",{onclick:()=>{state.activeNode=node.name;if(!assignBlockToSelection(node.name)){renderPalette();renderNoiseMixPalette();renderSelectedInspector();}}});
    button.className=`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-medium border text-left transition truncate ${state.activeNode===node.name?"bg-blue-600/20 border-blue-500 text-blue-200":"bg-cad-surface border-cad-border text-slate-300 hover:border-slate-500"}`;
    button.title=`${node.name}${node.internal?" · internal node":""}`;
    button.setAttribute("aria-pressed",String(state.activeNode===node.name));
    const swatch=vanElement("span");swatch.className="w-3 h-3 rounded-sm shrink-0 border border-white/20";swatch.style.backgroundColor=safePaletteColor(node.color);
    const label=vanElement("span");label.className="truncate";label.textContent=`${node.label||node.name}${node.internal?" · internal":""}`;
    van.add(button,swatch,label);
    return button;
  });
  if(!items.length){const empty=vanElement("div");empty.className="col-span-full text-[10px] text-slate-500 italic py-2";empty.textContent="No nodes match that search.";items.push(empty);}
  van.add(root,...items);
  $("activeNodeBadge").textContent=state.activeNode;
}
function renderNoiseMixPalette() {
  const root=$("noiseMixPalette");root.replaceChildren();
  if(!state.mixes.length){const empty=vanElement("div");empty.className="text-[10px] text-slate-500 italic py-1";empty.textContent="No noise mixes yet.";van.add(root,empty);return;}
  const rows=state.mixes.map((mix)=>{
    const row=vanElement("div");row.className="flex items-center justify-between gap-1 px-2 py-1 rounded-md border text-[11px] bg-cad-surface border-cad-border text-slate-300";
    const choose=vanElement("button",{onclick:()=>{state.activeNode=`mix:${mix.id}`;if(!assignBlockToSelection(state.activeNode)){renderPalette();renderSelectedInspector();}}});choose.className="flex-1 min-w-0 truncate text-left font-medium";choose.textContent=mix.name;choose.setAttribute("aria-label",`Select noise mix ${mix.name}`);
    const edit=vanElement("button",{onclick:()=>openMixModal(mix)});edit.className="text-[10px] text-amber-300 px-1";edit.textContent="Edit";edit.setAttribute("aria-label",`Edit noise mix ${mix.name}`);
    const rowNodes=[choose,edit];van.add(row,...rowNodes);return row;
  });
  van.add(root,...rows);
}
function renderMixProbabilityBar(): void {
  const bar = $("mixProbBar");
  bar.replaceChildren();
  if (!mixDraft) return;
  const total = mixDraft.entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.weight) || 0), 0) || 1;
  const segments = mixDraft.entries.map((entry) => {
    const segment = vanElement("div") as HTMLDivElement;
    segment.style.width = `${Math.max(0, Number(entry.weight) || 0) / total * 100}%`;
    segment.style.backgroundColor = safePaletteColor(entry.color || getNodeColor(entry.node));
    return segment;
  });
  van.add(bar, ...segments);
}
function renderMixDraft() {
  if (!mixDraft) return;
  $("mixNameInput").value = mixDraft.name;
  $("mixSeedInput").value = mixDraft.seed;
  $("mixTypeSelect").value = mixDraft.type;
  $("mixScaleInput").value = mixDraft.scale;
  $("mixScaleReadout").textContent = Number(mixDraft.scale).toFixed(2);
  $("mixScaleRow").classList.toggle("opacity-40", mixDraft.type === "hash");

  const list = $("mixEntriesList");
  list.replaceChildren();
  const rows = mixDraft.entries.map((entry, index) => {
    const row = vanElement("div");
    row.className = "flex items-center gap-1.5";
    const select = vanElement("select",{onchange:()=>{entry.node=select.value;entry.color=getNodeColor(entry.node);renderMixProbabilityBar();}}) as HTMLSelectElement;
    select.className = "flex-1 min-w-0 bg-cad-bg border border-cad-border rounded px-1.5 py-1 text-[11px] font-mono text-slate-200";
    for (const node of state.nodes) {
      const option = vanOption(node.name, node.name);
      option.selected = node.name === entry.node;
      van.add(select, option);
    }
    select.value = entry.node;
    const weight = vanElement("input",{oninput:()=>{entry.weight=Math.max(0,Number(weight.value)||0);renderMixProbabilityBar();}}) as HTMLInputElement;
    weight.type = "number";
    weight.min = "0";
    weight.value = String(entry.weight);
    weight.className = "w-14 bg-cad-bg border border-cad-border rounded px-1.5 py-1 text-[11px] font-mono text-amber-300";
    const remove = vanElement("button",{onclick:()=>{if(mixDraft&&mixDraft.entries.length>1){mixDraft.entries.splice(index,1);renderMixDraft();}}});
    remove.className = "text-slate-500 hover:text-rose-400 px-1";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${entry.node} from mix`);
    van.add(row, select, weight, remove);
    return row;
  });
  van.add(list, ...rows);
  renderMixProbabilityBar();
}
function openMixModal(mix=null) { mixDraft=mix?structuredClone(mix):{id:id("mix"),name:`Mix ${state.mixes.length+1}`,seed:4219,scale:.25,type:"value3d",entries:[{node:"default:stonebrick",weight:60,color:getNodeColor("default:stonebrick")},{node:"default:cobble",weight:40,color:getNodeColor("default:cobble")}]};renderMixDraft();$("mixModal").classList.remove("hidden"); }
function closeMixModal(){ $("mixModal").classList.add("hidden");mixDraft=null; }

function makeLayerCard(layer) {
  const card=vanElement("div",{onclick:(e)=>{if(e.target===card||e.target===top){state.activeLayerId=layer.id;setShapeSelection([]);renderAll();}}});card.className=`rounded-lg border p-2 bg-cad-surface ${layer.id===state.activeLayerId?"border-blue-500":"border-cad-border"}`;
  const top=vanElement("div");top.className="flex items-center gap-1 mb-1.5";
  const name=vanElement("input",{onchange:()=>{layer.name=name.value.trim()||layer.name;changed();}});name.value=layer.name;name.className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-slate-100 px-1";name.setAttribute("aria-label",`Floor name: ${layer.name}`);
  const up=vanElement("button",{onclick:()=>moveLayer(layer,1)});up.textContent="↑";up.title="Move layer up";up.setAttribute("aria-label","Move floor up");
  const down=vanElement("button",{onclick:()=>moveLayer(layer,-1)});down.textContent="↓";down.title="Move layer down";down.setAttribute("aria-label","Move floor down");
  const vis=vanElement("button",{onclick:()=>{pushUndo();layer.visible=!layer.visible;changed();}});vis.textContent=layer.visible?"◉":"○";vis.title="Toggle visibility";vis.setAttribute("aria-label","Toggle floor visibility");
  const del=vanElement("button",{onclick:()=>{if(state.layers.length<2){toast("Keep at least one floor.");return;}pushUndo();state.layers=state.layers.filter(l=>l!==layer);if(state.activeLayerId===layer.id){state.activeLayerId=state.layers[0].id;setShapeSelection([]);}changed();}});del.textContent="×";del.title="Delete floor";del.setAttribute("aria-label","Delete floor");
  van.add(top,name,up,down,vis,del);

  const controls=vanElement("div");controls.className="flex items-center gap-1.5 text-[10px]";
  const y=vanElement("input",{onchange:()=>{pushUndo();layer.startY=Number(y.value)||0;changed();}});y.type="number";y.value=String(layer.startY);y.title="Floor elevation";y.className="w-12 bg-cad-bg border border-cad-border rounded px-1 py-0.5 font-mono";y.setAttribute("aria-label",`Elevation for ${layer.name}`);
  const h=vanElement("input",{onchange:()=>{pushUndo();layer.height=Math.max(1,Math.min(2048,Number(h.value)||1));changed();}});h.type="number";h.min="1";h.max="2048";h.value=String(layer.height);h.title="Floor height";h.className="w-12 bg-cad-bg border border-cad-border rounded px-1 py-0.5 font-mono";h.setAttribute("aria-label",`Height for ${layer.name}`);
  const group=vanElement("select",{onchange:()=>{pushUndo();layer.groupId=group.value||null;changed();}}) as HTMLSelectElement;group.className="flex-1 min-w-0 bg-cad-bg border border-cad-border rounded px-1 py-0.5 text-[10px]";group.setAttribute("aria-label",`Group for ${layer.name}`);
  const groupOptions=[vanOption("","No group"),...state.groups.map((g)=>{const option=vanOption(g.id,g.name);option.selected=g.id===layer.groupId;return option;})];
  van.add(group,...groupOptions);group.value=layer.groupId||"";
  van.add(controls,"Y",y,"H",h,group);van.add(card,top,controls);

  return card;
}
function zeroBuildY(){
  if(!state.layers.length)return 0;
  const starts=state.layers.map(layer=>Math.round(Number(layer.startY)||0)),lowest=Math.min(...starts),lift=Math.max(0,-lowest);
  if(!lift){toast("Build is already at Y 0 or above.");return 0;}
  pushUndo();state.layers.forEach((layer,index)=>{layer.startY=starts[index]+lift;});changed();toast(`Lifted the whole build ${lift} block${lift===1?"":"s"}; lowest floor is now Y 0.`);return lift;
}
function moveLayer(layer,dir){const i=state.layers.indexOf(layer),j=i+dir;if(j<0||j>=state.layers.length)return;pushUndo();[state.layers[i],state.layers[j]]=[state.layers[j],state.layers[i]];changed();}
function renderLayers(){
  const root=$("layersList");root.replaceChildren();
  const rendered=new Set<string>(),groups=[];
  for(const g of state.groups){
    const members=state.layers.filter(l=>l.groupId===g.id),box=vanElement("div");box.className="rounded-lg border border-amber-500/40 bg-amber-950/15 overflow-hidden";
    const header=vanElement("div");header.className="px-2 py-1.5 bg-amber-900/20 border-b border-amber-500/30 flex items-center gap-1";
    const toggle=vanElement("button",{onclick:()=>{g.collapsed=!g.collapsed;renderLayers();}});toggle.textContent=g.collapsed?"▸":"▾";toggle.title=g.collapsed?"Expand group":"Collapse group";toggle.setAttribute("aria-label",toggle.title);toggle.setAttribute("aria-expanded",String(!g.collapsed));
    const title=vanElement("input",{onchange:()=>{g.name=title.value;changed();}});title.value=g.name;title.className="flex-1 min-w-0 bg-transparent text-[11px] font-semibold text-amber-200";title.setAttribute("aria-label",`Group name: ${g.name}`);
    const vis=vanElement("button",{onclick:()=>{pushUndo();const show=members.some(l=>!l.visible);members.forEach(l=>l.visible=show);changed();}});vis.textContent="◉";vis.title="Toggle group visibility";vis.setAttribute("aria-label","Toggle visibility for all floors in group");
    const del=vanElement("button",{onclick:()=>{pushUndo();members.forEach(l=>l.groupId=null);state.groups=state.groups.filter(x=>x!==g);changed();}});del.textContent="×";del.title="Ungroup layers";del.setAttribute("aria-label","Ungroup floors");
    van.add(header,toggle,title,vis,del);
    const cards=g.collapsed?[]:members.map((layer)=>{rendered.add(layer.id);return makeLayerCard(layer);});
    van.add(box,header,...cards);groups.push(box);
  }
  const ungrouped=state.layers.filter((layer)=>!rendered.has(layer.id)).map(makeLayerCard);
  van.add(root,...groups,...ungrouped);
}
function renderAll(){renderPalette();renderNoiseMixPalette();renderLayers();renderSelectedInspector();renderToolSettings();draw2D();if(renderer3D){renderer3D.invalidate();draw3D();}renderLuaOutput();}
function changed(){saveToStorage();renderAll();}
function renderToolSettings(){
  $("stepFacingControl").classList.toggle("hidden",state.tool!=="step");
  $("roofControls").classList.toggle("hidden",state.tool!=="roof");
  for(const button of document.querySelectorAll<HTMLElement>("[data-step-facing]"))button.classList.toggle("active",button.dataset.stepFacing===state.stepFacing);
  $("stepWidthInput").value=state.stepWidth;
  $("roofWidthInput").value=state.roofWidth;
  const pitch=`${state.roofRise}:${state.roofRun}`;$("roofPitchSelect").value=[...$("roofPitchSelect").options].some(option=>option.value===pitch)?pitch:"1:1";
}
function activateTool(toolId: string): void {
  const tool = toolRegistry.get(toolId);
  if (!tool) return;
  if (activeToolGesture) cancelGridGesture();
  state.tool = tool.id;
  activeTool.val = tool.id;
  gridCanvas.className = `block w-full h-full touch-none ${tool.id === "select" ? "canvas-pointer" : "canvas-crosshair"}`;
  renderToolSettings();
}
function mountToolGrid(): void {
  const root = $("toolGrid") as HTMLElement;
  root.replaceChildren();
  const ToolButton = (tool: BaseTool) => van.tags.button({
    type: "button",
    class: () => `tool-btn${activeTool.val === tool.id ? " active" : ""}`,
    title: tool.title || tool.label,
    "data-tool": tool.id,
    "aria-pressed": () => activeTool.val === tool.id,
    onclick: () => activateTool(tool.id),
  }, tool.label);
  van.add(root, ...toolRegistry.all().map(ToolButton));
}
function updateStepFacing(facing){if(!["+x","-x","+z","-z"].includes(facing))return;state.stepFacing=facing;renderToolSettings();saveToStorage();draw2D();}
function pointInPoly(x,y,p){let inside=false;for(let i=0,j=3;i<4;j=i++){const xi=p[i*2],yi=p[i*2+1],xj=p[j*2],yj=p[j*2+1];if((yi>y)!==(yj>y)&&x<((xj-xi)*(y-yi))/((yj-yi)||1e-9)+xi)inside=!inside;}return inside;}
function renderLuaCode(){
  const vm=state.luaMethod==="voxelmanip", lines=[],treeSaplings=requiredSaplingGrowers(),treeFunctions=[...new Set(treeSaplings.map(node=>SAPLING_GROWTH_FUNCTIONS[node]))];
  const cmd=(state.luaCmdName||"build_plan").replace(/[^a-zA-Z0-9_]/g,"")||"build_plan";
  const minY=Math.min(0,...state.layers.filter(l=>l.visible).map(l=>Math.floor(l.startY)));
  lines.push("-- Generated by Luanti Architect",`-- Grid: ${state.gridSize}x${state.gridSize} | Floors: ${state.layers.length} | Method: ${vm?"VoxelManip":"set_node"}`,"local function build_structure(origin)","  local FULL_BLOCK_VARIANTS={}");
  if(treeFunctions.length){
    for(const fn of treeFunctions)lines.push(`  if type(default) ~= "table" or type(default.${fn}) ~= "function" then error(${JSON.stringify(`Minetest Game function default.${fn} is unavailable`)}) end`);
    lines.push("  local SAPLING_GROWTH={",...treeSaplings.map(node=>`    [${JSON.stringify(node)}]=${JSON.stringify(SAPLING_GROWTH_FUNCTIONS[node])},`),"  }","  local sapling_positions={}","  local function track_sapling(x,y,z,node) local grow=SAPLING_GROWTH[node];local pos={x=origin.x+x,y=origin.y+y,z=origin.z+z};local key=pos.x..\",\"..pos.y..\",\"..pos.z;if grow then sapling_positions[key]={pos=pos,node=node,grow=grow} else sapling_positions[key]=nil end end");
  }
  const trackSapling=treeFunctions.length?";track_sapling(x,y,z,node)":"";
  if(vm) lines.push(`  local minp={x=origin.x,y=origin.y+${minY},z=origin.z}`,`  local maxp={x=origin.x+${state.gridSize-1},y=origin.y+${getMaxY()},z=origin.z+${state.gridSize-1}}`,"  local vm=minetest.get_voxel_manip()","  local emin,emax=vm:read_from_map(minp,maxp)","  local area=VoxelArea:new({MinEdge=emin,MaxEdge=emax})","  local data=vm:get_data()","  local param2data=vm:get_param2_data()","  local function put(x,y,z,node,param2)","    if node~=\"skip\" then local i=area:index(origin.x+x,origin.y+y,origin.z+z);data[i]=minetest.get_content_id(node);param2data[i]=param2 or 0"+trackSapling+" end","  end");
  else lines.push("  local function put(x,y,z,node,param2)",`    if node~=\"skip\" then minetest.set_node({x=origin.x+x,y=origin.y+y,z=origin.z+z},{name=node,param2=param2 or 0})${trackSapling} end`,"  end");
  lines.push("  local STAIR_VARIANTS={",...Object.entries(STAIR_VARIANTS).map(([base,stair])=>`    [${JSON.stringify(base)}]=${JSON.stringify(stair)},`),"  }","  local function putMix(x,y,z,node,param2,asStair) if asStair==true then local mapped=STAIR_VARIANTS[node];if mapped then node=mapped elseif not node:find(\":stair_\",1,true) then param2=nil end elseif asStair==false then node=FULL_BLOCK_VARIANTS[node] or node;param2=nil end;put(x,y,z,node,param2) end","  local function box(x1,y1,z1,x2,y2,z2,node,hollow)","    local ax,bx=math.min(x1,x2),math.max(x1,x2); local az,bz=math.min(z1,z2),math.max(z1,z2)","    for y=y1,y2 do for z=az,bz do for x=ax,bx do if not hollow or x==ax or x==bx or z==az or z==bz then putMix(x,y,z,node) end end end end","  end","  local function line(x1,y,z1,x2,z2,h,node)","    local dx,dz=math.abs(x2-x1),math.abs(z2-z1); local sx=x1<x2 and 1 or -1; local sz=z1<z2 and 1 or -1","    local err,x,z=dx-dz,x1,z1","    while true do for yy=y,y+h-1 do putMix(x,yy,z,node) end; if x==x2 and z==z2 then break end; local e=2*err; if e>-dz then err=err-dz;x=x+sx end; if e<dx then err=err+dx;z=z+sz end end","  end","  local function circle(cx,y,cz,r,h,node,hollow)","    if hollow then local x,z,err=r,0,1-r; if r<=0 then for yy=y,y+h-1 do putMix(cx,yy,cz,node) end; return end; while x>=z do for yy=y,y+h-1 do putMix(cx+x,yy,cz+z,node);putMix(cx+z,yy,cz+x,node);putMix(cx-z,yy,cz+x,node);putMix(cx-x,yy,cz+z,node);putMix(cx-x,yy,cz-z,node);putMix(cx-z,yy,cz-x,node);putMix(cx+z,yy,cz-x,node);putMix(cx+x,yy,cz-z,node) end; z=z+1; if err<0 then err=err+2*z+1 else x=x-1;err=err+2*(z-x)+1 end end; return end","    for yy=y,y+h-1 do for dz=-r,r do for dx=-r,r do if dx*dx+dz*dz<=r*r+r*.45 then putMix(cx+dx,yy,cz+dz,node) end end end end","  end","  local function stair_run(x1,y,z1,x2,z2,node) local dx,dz=x2-x1,z2-z1; if math.abs(dx)>=math.abs(dz) then local sx=dx<0 and -1 or 1; local p2=minetest.dir_to_facedir({x=sx,y=0,z=0}); for i=0,math.abs(dx) do putMix(x1+sx*i,y+i,z1,node,p2,true) end else local sz=dz<0 and -1 or 1; local p2=minetest.dir_to_facedir({x=0,y=0,z=sz}); for i=0,math.abs(dz) do putMix(x1,y+i,z1+sz*i,node,p2,true) end end end");
  lines.push(`  local function stair_facedir(dir)
    if dir=="-x" then return minetest.dir_to_facedir({x=-1,y=0,z=0}) elseif dir=="+z" then return minetest.dir_to_facedir({x=0,y=0,z=1}) elseif dir=="-z" then return minetest.dir_to_facedir({x=0,y=0,z=-1}) end
    return minetest.dir_to_facedir({x=1,y=0,z=0})
  end`,`  local function stair_step(x,y,z,node,facing,width)
    width=math.max(1,math.min(128,math.floor(width or 1))); local start=-math.floor((width-1)/2); local p2=stair_facedir(facing or "+x")
    if facing=="+x" or facing=="-x" then for w=0,width-1 do putMix(x,y,z+start+w,node,p2,true) end else for w=0,width-1 do putMix(x+start+w,y,z,node,p2,true) end end
  end`,`  stair_run=function(x1,y,z1,x2,z2,node,facing)
    local dx,dz=x2-x1,z2-z1
    if dx==0 and dz==0 then putMix(x1,y,z1,node,stair_facedir(facing or "+x"),true); return end
    if math.abs(dx)>=math.abs(dz) then local sx=dx<0 and -1 or 1; local p2=stair_facedir(sx>0 and "+x" or "-x"); for i=0,math.abs(dx) do putMix(x1+sx*i,y+i,z1,node,p2,true) end
    else local sz=dz<0 and -1 or 1; local p2=stair_facedir(sz>0 and "+z" or "-z"); for i=0,math.abs(dz) do putMix(x1,y+i,z1+sz*i,node,p2,true) end end
  end`);
  lines.push(roofRunLua());
  lines.push("  for base,stair in pairs(STAIR_VARIANTS) do FULL_BLOCK_VARIANTS[stair]=base end");
  const used=new Set(); for(const layer of state.layers) if(layer.visible) for(const shape of layer.shapes) if(shape.node?.startsWith("mix:")) used.add(shape.node.slice(4));
  if(used.size){
    lines.push("  local function u32(n) return n%4294967296 end","  local function bxor(a,b) local r,bit=0,1; while a>0 or b>0 do if a%2~=b%2 then r=r+bit end; a,b,bit=math.floor(a/2),math.floor(b/2),bit*2 end; return r end","  local function hash3(x,y,z,seed) local h=u32(x*374761393+y*668265263+z*2147483647+seed*1274126177); h=u32(bxor(h,math.floor(h/8192))*1274126177); return u32(bxor(h,math.floor(h/65536)))/4294967296 end","  local function smooth(t) return t*t*(3-2*t) end","  local function noise3(x,y,z,seed) local xi,yi,zi=math.floor(x),math.floor(y),math.floor(z); local xf,yf,zf=smooth(x-xi),smooth(y-yi),smooth(z-zi); local function h(a,b,c) return hash3(xi+a,yi+b,zi+c,seed) end; local function l(a,b,t) return a+(b-a)*t end; local x00=l(h(0,0,0),h(1,0,0),xf); local x10=l(h(0,1,0),h(1,1,0),xf); local x01=l(h(0,0,1),h(1,0,1),xf); local x11=l(h(0,1,1),h(1,1,1),xf); return l(l(x00,x10,yf),l(x01,x11,yf),zf) end","  local MIXES={");
    for(const m of state.mixes.filter(m=>used.has(m.id))){const seed=state.useGlobalSeed?state.globalSeed:m.seed;lines.push(`    [${JSON.stringify(m.id)}]={seed=${seed},kind=${JSON.stringify(m.type)},scale=${Number(m.scale)||.25},entries={`);for(const e of m.entries)lines.push(`      {node=${JSON.stringify(e.node)},weight=${Math.max(0,Number(e.weight)||0)}},`);lines.push("    }},");}
    lines.push("  }","  putMix=function(x,y,z,node,param2,asStair) if node:sub(1,4)==\"mix:\" then local m=MIXES[node:sub(5)]; if not m then return end; local t=(m.kind==\"hash\") and hash3(x,y,z,m.seed) or noise3(x*m.scale,y*m.scale,z*m.scale,m.seed); local total=0; for _,e in ipairs(m.entries) do total=total+e.weight end; local n=t*total; for _,e in ipairs(m.entries) do n=n-e.weight;if n<=0 then node=e.node;break end end end; if asStair==true then local mapped=STAIR_VARIANTS[node];if mapped then node=mapped elseif not node:find(\":stair_\",1,true) then param2=nil end elseif asStair==false then node=FULL_BLOCK_VARIANTS[node] or node;param2=nil end; put(x,y,z,node,param2) end");
  }
  for(const layer of state.layers){if(!layer.visible)continue;const y=Math.round(layer.startY),h=Math.max(1,Math.round(layer.height));lines.push(`  -- ${layer.name.replace(/[\r\n]/g," ")} (Y ${y}..${y+h-1})`);for(const shape of layer.shapes){const node=JSON.stringify(shape.node);if(shape.type==="stairs")lines.push(`  stair_run(${shape.x1},${y},${shape.z1},${shape.x2},${shape.z2},${node},${JSON.stringify(normalizeFacing(shape.facing))})`);else if(shape.type==="step")lines.push(`  stair_step(${shape.x},${y},${shape.z},${node},${JSON.stringify(normalizeFacing(shape.facing))},${Math.max(1,Math.min(128,Math.round(Number(shape.width)||1)))})`);else if(shape.type==="roof")lines.push(`  roof_run(${shape.x1},${y},${shape.z1},${shape.x2},${shape.z2},${node},${Math.max(1,Math.min(128,Math.round(Number(shape.width)||1)))},${Math.max(1,Math.min(2,Math.round(Number(shape.rise)||1)))},${Math.max(1,Math.min(3,Math.round(Number(shape.run)||1)))})`);else if(shape.type==="rect")lines.push(`  for yy=${y},${y+h-1} do box(${shape.x1},yy,${shape.z1},${shape.x2},yy,${shape.z2},${node},${shape.hollow?"true":"false"}) end`);else if(shape.type==="circle")lines.push(`  circle(${shape.cx},${y},${shape.cz},${Math.max(0,shape.r)},${h},${node},${shape.hollow?"true":"false"})`);else if(shape.type==="line")lines.push(`  line(${shape.x1},${y},${shape.z1},${shape.x2},${shape.z2},${h},${node})`);}}
  if(vm)lines.push("  vm:set_data(data)","  vm:set_param2_data(param2data)","  vm:write_to_map()");
  if(treeFunctions.length)lines.push("  local saplings_to_grow={}","  for _,sapling in pairs(sapling_positions) do if minetest.get_node(sapling.pos).name==sapling.node then saplings_to_grow[#saplings_to_grow+1]=sapling end end","  table.sort(saplings_to_grow,function(a,b) if a.pos.x~=b.pos.x then return a.pos.x<b.pos.x elseif a.pos.y~=b.pos.y then return a.pos.y<b.pos.y end return a.pos.z<b.pos.z end)","  for _,sapling in ipairs(saplings_to_grow) do default[sapling.grow](sapling.pos) end");
  lines.push("end");
  if(state.luaIncludeCmd)lines.push("",`minetest.register_chatcommand(${JSON.stringify(cmd)}, {`,`  description = "Build this plan at your position",`,`  func = function(name)`,`    local player=minetest.get_player_by_name(name); if not player then return false,"Player not found" end`,`    build_structure(vector.round(player:get_pos())); return true,"Built ${cmd}!"`,`  end`,`})`);
  return lines.join("\n");
}
function getMaxY(){let maxY=0;for(const layer of state.layers){if(layer.visible===false)continue;const y=Math.round(layer.startY),height=Math.max(1,Math.round(layer.height));maxY=Math.max(maxY,y+height-1);for(const shape of layer.shapes||[])if(isSlopeShape(shape))maxY=Math.max(maxY,y+slopeMaxOffset(shape));}return maxY;}
function renderLuaOutput(){const out=$("luaCodeOutput");if(out)out.textContent=renderLuaCode();}
const MAX_RUN_BLOCKS=2000000, MAX_RUN_CANDIDATES=3000000, RUN_CHUNK_BLOCKS=8000;
function packRunCoord(x,y,z){return (y+2048)*16384+z*128+x;}
function unpackRunCoord(key){return{x:key%128,z:Math.floor(key/128)%128,y:Math.floor(key/16384)-2048};}
async function compileRunBlocks(onProgress: (message: string) => void = ()=>{}){
  const finalBlocks=new Map(); let candidates=0,visited=0;
  for(const layer of state.layers){
    if(layer.visible===false)continue;
    const y0=Math.round(Number(layer.startY)||0),height=Math.max(1,Math.min(2048,Math.round(Number(layer.height)||1)));
    if(y0 < -2048 || y0 > 2048)throw Error(`Layer “${layer.name}” is outside the supported Y range (-2048 to 2048).`);
    for(const shape of layer.shapes||[]){
      const cells=getShapeCells(shape),isSlope=isSlopeShape(shape),shapeHeight=isSlope?slopeMaxOffset(shape)+1:height;
      if(y0+shapeHeight-1>2048)throw Error(`Shape on “${layer.name}” rises above the supported Y range (2048).`);
      candidates+=cells.length*(isSlope?1:height);
      if(candidates>MAX_RUN_CANDIDATES)throw Error(`Run exceeds ${MAX_RUN_CANDIDATES.toLocaleString()} planned placements; reduce the plan before sending.`);
      const place=(x,y,z,facing=null,asStair=null)=>{
        visited++;
        if(x>=0&&z>=0&&x<state.gridSize&&z<state.gridSize){
          const resolved=resolveNode(shape.node,x,y,z);let node=resolved?.node;
          if((asStair===true||asStair===false)&&node!=="air"&&node!=="skip")node=nodeForCellRole(node,asStair,STAIR_VARIANTS,FULL_BLOCK_VARIANTS);
          if(typeof node!=="string")throw Error("A shape resolved to an invalid block.");
          if(node!=="skip"){
            const block: { node: string; facing?: string } = {node};if(facing&&asStair!==false&&isStairNode(node))block.facing=facing;
            finalBlocks.set(packRunCoord(x,y,z),block);
            if(finalBlocks.size>MAX_RUN_BLOCKS)throw Error(`This plan resolves to more than ${MAX_RUN_BLOCKS.toLocaleString()} blocks; per-run limit reached.`);
          }
        }
        return visited%50000===0;
      };
      if(isSlope){
        for(const [x,z,offset,facing,isStair] of cells){const stairCell=isStair!==false;if(place(x,y0+(Number(offset)||0),z,stairCell?facing:null,stairCell)){onProgress(`Resolving slope: ${visited.toLocaleString()} / ${candidates.toLocaleString()} placements…`);await new Promise<void>(resolve=>window.setTimeout(resolve,0));}}
      }else{
        for(let y=y0;y<y0+height;y++)for(const [x,z] of cells){if(place(x,y,z)){onProgress(`Resolving plan: ${visited.toLocaleString()} / ${candidates.toLocaleString()} placements…`);await new Promise<void>(resolve=>window.setTimeout(resolve,0));}}
      }
    }
  }
  if(!finalBlocks.size)throw Error("There are no visible blocks to run.");
  return finalBlocks;
}
function setRunStatus(message,kind="info"){const el=$("runBridgeStatus");el.textContent=message;el.className=kind==="error"?"text-rose-300":"text-slate-300";}
async function fetchBridge(path: string, token = "", options: RequestInit = {}): Promise<any>{
  const headers={...(options.body?{"Content-Type":"application/json"}:{}),...(token?{Authorization:`Bearer ${token}`}:{})};
  const response=await fetch(path,{...options,headers});
  let data: any = {};try{data=await response.json();}catch{}
  if(!response.ok)throw Error(data.error||`Bridge request failed (${response.status}).`);
  return data;
}
async function updateBridgeStatus(){
  try{const data=await fetchBridge("/api/bridge/status");setRunStatus(data.connected?"Bridge connected to a running Luanti world.":"Bridge offline. Start the target world with the companion mod enabled.");}
  catch{setRunStatus("Could not reach the local bridge. Start Luanti Architect with node serve.mjs.","error");}
}
async function sendBuildToLuanti(){
  const button=$("btnConfirmRun");
  if($("runModal").dataset.complete==="true"){closeRunModal();return;}
  let jobId=null,committed=false;
  button.disabled=true;button.textContent="Preparing…";
  try{
    const token=$("runBridgeToken").value.trim();if(token.length<16)throw Error("Paste the bridge token from the Luanti Architect server terminal.");
    const origin={x:Number($("runOriginX").value),y:Number($("runOriginY").value),z:Number($("runOriginZ").value)};
    for(const [axis,value] of Object.entries(origin))if(!Number.isSafeInteger(value)||Math.abs(value)>30000)throw Error(`Origin ${axis.toUpperCase()} must be a whole number between -30,000 and 30,000.`);
    setRunStatus("Resolving layers and block mixes…");
    const blocks=await compileRunBlocks(message=>setRunStatus(message));
    const blockCount=blocks.size,chunkCount=Math.ceil(blockCount/RUN_CHUNK_BLOCKS);
    setRunStatus(`Preparing ${blockCount.toLocaleString()} final blocks in ${chunkCount.toLocaleString()} upload chunks…`);button.textContent="Starting upload…";
    const started=await fetchBridge("/api/bridge/jobs",token,{method:"POST",body:JSON.stringify({origin,blockCount})});jobId=started.id;
    const iterator=blocks.entries();
    for(let chunkIndex=0;chunkIndex<chunkCount;chunkIndex++){
      const chunk=[];
      for(let i=0;i<RUN_CHUNK_BLOCKS&&chunkIndex*RUN_CHUNK_BLOCKS+i<blockCount;i++){
        const next=iterator.next();if(next.done)throw Error("Block stream ended before the declared count.");
        chunk.push({...unpackRunCoord(next.value[0]),...next.value[1]});
      }
      await fetchBridge(`/api/bridge/jobs/${jobId}/chunks/${chunkIndex}`,token,{method:"PUT",body:JSON.stringify({blocks:chunk})});
      if(chunkIndex%4===0||chunkIndex===chunkCount-1){const sent=Math.min((chunkIndex+1)*RUN_CHUNK_BLOCKS,blockCount);setRunStatus(`Uploading build: ${sent.toLocaleString()} / ${blockCount.toLocaleString()} blocks…`);button.textContent=`Uploading ${Math.round(sent/blockCount*100)}%`;}
    }
    const end=iterator.next();if(!end.done)throw Error("Block stream contains more entries than declared.");
    await fetchBridge(`/api/bridge/jobs/${jobId}/commit`,token,{method:"POST"});committed=true;blocks.clear();
    setRunStatus(`Uploaded ${blockCount.toLocaleString()} blocks. Luanti is preflighting, loading mapblocks, and applying the build…`);button.textContent="Running…";
    const deadline=Date.now()+900000;
    while(Date.now()<deadline){
      await new Promise(resolve=>setTimeout(resolve,1200));
      const status=await fetchBridge(`/api/bridge/jobs/${jobId}`,token);
      if(status.status==="running"&&status.progress?.message)setRunStatus(status.progress.message);
      if(status.status==="completed"){
        setRunStatus(status.message||"Build applied successfully.");$("runModal").dataset.complete="true";button.textContent="Done";button.disabled=false;toast(`Luanti applied ${blockCount.toLocaleString()} blocks`);return;
      }
      if(status.status==="failed")throw Error(status.message||"Luanti rejected the build.");
    }
    throw Error(`Build ${jobId} is still pending. Check the Luanti server log before retrying.`);
  }catch(error){
    if(jobId&&!committed)await fetchBridge(`/api/bridge/jobs/${jobId}`,$("runBridgeToken").value.trim(),{method:"DELETE"}).catch(()=>{});
    setRunStatus(error.message||String(error),"error");button.textContent="Send build";button.disabled=false;
  }
}
function closeRunModal(){$("runModal").classList.add("hidden");$("runModal").dataset.complete="false";$("btnConfirmRun").textContent="Send build";$("btnConfirmRun").disabled=false;}

function assignBlockToSelection(node){const shapes=selectedShapes();if(!shapes.length||!node||shapes.every(shape=>shape.node===node))return false;pushUndo();for(const shape of shapes)shape.node=node;changed();toast(`${shapes.length} selected shape${shapes.length===1?"":"s"} set to ${node}`);return true;}
function renderSelectedInspector(){
  const panel=$("selectedShapePanel"),info=$("selectedShapeInfo"),title=$("selectedShapeTitle"),deleteButton=$("btnDeleteSelected"),shapes=selectedShapes();
  if(!shapes.length){panel.classList.add("hidden");return;}
  panel.classList.remove("hidden");
  title.textContent=shapes.length===1?"Selected Shape":`${shapes.length} Shapes Selected`;
  deleteButton.textContent=shapes.length===1?"Delete":`Delete ${shapes.length}`;
  info.replaceChildren();
  const controls=[];
  if(shapes.length===1){
    const shape=shapes[0],fields=shape.type==="circle"?["cx","cz","r"]:shape.type==="step"?["x","z","width"]:shape.type==="roof"?["x1","z1","x2","z2","width","rise","run"]:["x1","z1","x2","z2"];
    for(const field of fields){
      const label=vanElement("label");label.className="inline-flex items-center gap-1 mr-2 mb-1 text-[10px] text-slate-400";
      const input=vanElement("input",{onchange:()=>{pushUndo();let value=Math.round(Number(input.value)||0);if(field==="width")value=Math.max(1,Math.min(128,value));if(field==="rise")value=Math.max(1,Math.min(2,value));if(field==="run")value=Math.max(1,Math.min(3,value));shape[field]=value;changed();}}) as HTMLInputElement;input.type="number";input.value=String(shape[field]??(field==="width"?1:0));input.className="w-12 bg-cad-bg border border-cad-border rounded px-1 py-0.5 text-slate-100";input.setAttribute("aria-label",field.toUpperCase());
      if(field==="width"){input.min="1";input.max="128";}if(field==="rise"){input.min="1";input.max="2";}if(field==="run"){input.min="1";input.max="3";}
      van.add(label,field.toUpperCase(),input);controls.push(label);
    }
    if(shape.type==="step"){
      const label=vanElement("label");label.className="inline-flex items-center gap-1 mr-2 mb-1 text-[10px] text-slate-400";
      const select=vanElement("select",{onchange:()=>{pushUndo();shape.facing=select.value;changed();}}) as HTMLSelectElement;select.className="bg-cad-bg border border-cad-border rounded px-1 py-0.5 text-slate-100";select.setAttribute("aria-label","Facing");
      const options=["+x","-x","+z","-z"].map((facing)=>{const option=vanOption(facing,facing);option.selected=facing===(shape.facing||state.stepFacing);return option;});van.add(select,...options);select.value=shape.facing||state.stepFacing;
      van.add(label,"FACING",select);controls.push(label);
    }
  }
  const blocks=new Set(shapes.map(shape=>shape.node)),summary=vanElement("div");summary.className="text-[10px] text-slate-400 mt-1";
  summary.textContent=blocks.size===1?`Block: ${shapes[0].node} · click a palette block to change`:`${shapes.length} selected · mixed blocks; choose a palette block to set all`;
  van.add(info,...controls,summary);
}

function renderMixSyntaxHelpers(){return "";}
function generateLuaCode(){return renderLuaCode();}
function renderNoiseMixEntries(){renderMixDraft();}

function pointerPos(canvas,e){const r=canvas.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top};}

const viewerStatus={};
renderer3D=createRenderer({canvas:preview3DCanvas,getProject:()=>state,getShapeCells,resolveBlock:(ref,x,y,z,isStair)=>resolveShapeBlock(ref,x,y,z,isStair),onStats:(s)=>{$("voxelCountBadge").textContent=`${s.voxels.toLocaleString()} blocks`;$('voxelCountBadge').dataset.buildCount=String(s.buildCount);$('voxelCountBadge').dataset.buildMs=String(s.buildMs);$("faceCountBadge").textContent=`${s.drawn.toLocaleString()} visible / ${s.faces.toLocaleString()} surface${s.sampled?" · LOD":""}`;},onStatus:(text)=>{$("faceCountBadge").title=text;if(text)$('faceCountBadge').textContent=text;}});
function setViewMode(mode){state.viewMode=mode;const p2=$("pane2D"),p3=$("pane3D");p2.classList.toggle("hidden",mode==="3d");p3.classList.toggle("hidden",mode==="2d");for(const b of [$("viewMode2D"),$("viewModeSplit"),$("viewMode3D")])b.classList.remove("bg-blue-600","text-white");$(mode==="2d"?"viewMode2D":mode==="3d"?"viewMode3D":"viewModeSplit").classList.add("bg-blue-600","text-white");requestAnimationFrame(()=>{draw2D();draw3D();});}

function moveTo(view){setViewMode(view);}
function setCameraAngle(angle: string): void {
  if(angle==="iso"){cam3D.yaw=Math.PI/4;cam3D.pitch=.58;}
  else if(angle==="front"){cam3D.yaw=0;cam3D.pitch=.3;}
  else if(angle==="east"){cam3D.yaw=Math.PI/2;cam3D.pitch=.3;}
  else if(angle==="top"){cam3D.yaw=0;cam3D.pitch=1.45;}
  draw3D();
}
function createUIEvents(): UIEventMap {
  return {
    viewMode2D: { onclick: () => moveTo("2d") },
    viewModeSplit: { onclick: () => moveTo("split") },
    viewMode3D: { onclick: () => moveTo("3d") },
    btnUndo: { onclick: undo },
    btnLoadExample: { onclick: loadExampleTower },
    btnExportJSON: { onclick: () => { const blob=new Blob([snapshot()],{type:"application/json"}),url=URL.createObjectURL(blob),a=vanElement("a");a.href=url;a.download="luanti-architect-plan.json";a.click();URL.revokeObjectURL(url);toast("Saved project JSON"); } },
    btnRunLuanti: { onclick: () => { $("runModal").classList.remove("hidden");$("runModal").dataset.complete="false";$("btnConfirmRun").textContent="Send build";$("runBridgeToken").value="";setRunStatus("Checking local bridge…");updateBridgeStatus(); } },
    btnClearProject: { onclick: () => { pushUndo();createBlankProject();saveToStorage();renderAll(); } },
    btnConfirmRun: { onclick: sendBuildToLuanti },
    btnCancelRun: { onclick: closeRunModal },
    btnCloseRunModal: { onclick: closeRunModal },
    runModal: { onclick: (e: MouseEvent) => { if(e.target===$("runModal"))closeRunModal(); } },
    btnAddLayer: { onclick: () => { pushUndo();const l=activeLayer(),next={id:id("layer"),name:`Floor ${state.layers.length+1}`,startY:l?l.startY+l.height:0,height:4,visible:true,groupId:l?.groupId||null,shapes:[]};const i=state.layers.indexOf(l);state.layers.splice(i+1,0,next);state.activeLayerId=next.id;changed(); } },
    btnZeroBuildY: { onclick: zeroBuildY },
    btnAddGroup: { onclick: () => { pushUndo();const g={id:id("group"),name:`Group ${state.groups.length+1}`,collapsed:false};state.groups.push(g);const l=activeLayer();if(l)l.groupId=g.id;changed(); } },
    gridSizeSelect: { onchange: () => { pushUndo();state.gridSize=Number($("gridSizeSelect").value);cam2D.zoom=1;cam2D.panX=cam2D.panY=0;changed(); } },
    toggleOnion: { onchange: () => { state.onionSkin=$("toggleOnion").checked;draw2D(); } },
    onionMode: { onchange: () => { state.onionMode=$("onionMode").value;draw2D(); } },
    btnZoomIn: { onclick: () => { cam2D.zoom=Math.min(12,cam2D.zoom*1.2);$("zoomReadout").textContent=`${Math.round(cam2D.zoom*100)}%`;draw2D(); } },
    btnZoomOut: { onclick: () => { cam2D.zoom=Math.max(.4,cam2D.zoom/1.2);$("zoomReadout").textContent=`${Math.round(cam2D.zoom*100)}%`;draw2D(); } },
    btnResetView: { onclick: () => { cam2D.zoom=1;cam2D.panX=cam2D.panY=0;$("zoomReadout").textContent="100%";draw2D(); } },
    nodeSearch: { oninput: renderPalette },
    "stepFacing:+x": { onclick: () => updateStepFacing("+x") },
    "stepFacing:-x": { onclick: () => updateStepFacing("-x") },
    "stepFacing:+z": { onclick: () => updateStepFacing("+z") },
    "stepFacing:-z": { onclick: () => updateStepFacing("-z") },
    stepWidthInput: { onchange: () => { state.stepWidth=Math.max(1,Math.min(128,Math.round(Number($("stepWidthInput").value)||1)));renderToolSettings();saveToStorage();draw2D(); } },
    roofWidthInput: { onchange: () => { state.roofWidth=Math.max(1,Math.min(128,Math.round(Number($("roofWidthInput").value)||1)));renderToolSettings();saveToStorage();draw2D(); } },
    roofPitchSelect: { onchange: () => { const [rise,run]=$("roofPitchSelect").value.split(":").map(Number);state.roofRise=rise;state.roofRun=run;saveToStorage();draw2D(); } },
    btnDeleteSelected: { onclick: () => { const layer=activeLayer(),selected=new Set(selectionIds());if(!layer||!selected.size)return;pushUndo();layer.shapes=layer.shapes.filter(shape=>!selected.has(shape.id));setShapeSelection([]);changed(); } },
    btnAddCustomNode: { onclick: () => { const name=$("customNodeName").value.trim(),color=$("customNodeColor").value;if(!/^[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/.test(name)){toast("Use a node name like mod:node_name.");return;}let node=state.nodes.find(n=>n.name===name);if(node)node.color=color;else state.nodes.push({name,label:name.split(":")[1].replace(/_/g," "),color});state.activeNode=name;$("customNodeName").value="";changed();toast(`Added ${name}`); } },
    btnNewMix: { onclick: () => openMixModal() },
    btnCloseMixModal: { onclick: closeMixModal },
    btnCancelMix: { onclick: closeMixModal },
    mixModal: { onclick: (e: MouseEvent) => { if(e.target===$("mixModal"))closeMixModal(); } },
    btnRandomizeSeed: { onclick: () => { const seed=Math.floor(Math.random()*999999);$("mixSeedInput").value=seed;if(mixDraft)mixDraft.seed=seed; } },
    btnAddMixEntry: { onclick: () => { if(mixDraft){mixDraft.entries.push({node:"default:stone",weight:10,color:getNodeColor("default:stone")});renderMixDraft();} } },
    mixTypeSelect: { onchange: () => { if(mixDraft)mixDraft.type=$("mixTypeSelect").value;$("mixScaleRow").classList.toggle("opacity-40",$("mixTypeSelect").value==="hash"); } },
    mixScaleInput: { oninput: () => { if(mixDraft)mixDraft.scale=Number($("mixScaleInput").value);$("mixScaleReadout").textContent=Number($("mixScaleInput").value).toFixed(2); } },
    mixSeedInput: { oninput: () => { if(mixDraft)mixDraft.seed=Number($("mixSeedInput").value)||0; } },
    mixNameInput: { oninput: () => { if(mixDraft)mixDraft.name=$("mixNameInput").value; } },
    btnSaveMix: { onclick: () => { if(!mixDraft)return;mixDraft.name=$("mixNameInput").value.trim()||"Noise Mix";mixDraft.seed=Number($("mixSeedInput").value)||0;mixDraft.type=$("mixTypeSelect").value;mixDraft.scale=Number($("mixScaleInput").value)||.25;const i=state.mixes.findIndex(m=>m.id===mixDraft.id);if(i<0)state.mixes.push(mixDraft);else state.mixes[i]=mixDraft;state.activeNode=`mix:${mixDraft.id}`;mixDraft=null;closeMixModal();changed(); } },
    btnDeleteMix: { onclick: () => { if(!mixDraft)return;state.mixes=state.mixes.filter(m=>m.id!==mixDraft.id);if(state.activeNode===`mix:${mixDraft.id}`)state.activeNode="default:stonebrick";closeMixModal();changed(); } },
    useGlobalSeed: { onchange: () => { pushUndo();state.useGlobalSeed=$("useGlobalSeed").checked;$("globalSeedInput").disabled=!state.useGlobalSeed;changed(); } },
    globalSeedInput: { oninput: () => { state.globalSeed=Number($("globalSeedInput").value)||0;saveToStorage();draw2D();renderer3D.invalidate();draw3D();renderLuaOutput(); } },
    inputImportJSON: { onchange: async (e: Event) => { const input=e.currentTarget as HTMLInputElement,file=input.files?.[0];if(!file)return;try{const data=await file.text();pushUndo();loadSnapshot(data);changed();toast("Loaded project JSON");}catch(err){toast(`Invalid project: ${err.message}`);}finally{input.value="";} } },
    luaMethodSelect: { onchange: () => { state.luaMethod=$("luaMethodSelect").value;saveToStorage();renderLuaOutput(); } },
    luaIncludeChatCmd: { onchange: () => { state.luaIncludeCmd=$("luaIncludeChatCmd").checked;saveToStorage();renderLuaOutput(); } },
    luaCmdName: { oninput: () => { state.luaCmdName=$("luaCmdName").value;saveToStorage();renderLuaOutput(); } },
    tabBtnLayers: { onclick: () => { $("tabContentLayers").classList.remove("hidden");$("tabContentLayers").classList.add("flex");$("tabContentLua").classList.add("hidden");$("tabContentLua").classList.remove("flex");$("tabBtnLayers").classList.add("border-blue-500","text-blue-400","bg-cad-surface/40");$("tabBtnLayers").classList.remove("border-transparent","text-slate-400");$("tabBtnLua").classList.remove("border-blue-500","text-blue-400","bg-cad-surface/40");$("tabBtnLua").classList.add("border-transparent","text-slate-400"); } },
    tabBtnLua: { onclick: () => { $("tabContentLua").classList.remove("hidden");$("tabContentLua").classList.add("flex");$("tabContentLayers").classList.add("hidden");$("tabContentLayers").classList.remove("flex");$("tabBtnLua").classList.add("border-blue-500","text-blue-400","bg-cad-surface/40");$("tabBtnLua").classList.remove("border-transparent","text-slate-400");$("tabBtnLayers").classList.remove("border-blue-500","text-blue-400","bg-cad-surface/40");$("tabBtnLayers").classList.add("border-transparent","text-slate-400");renderLuaOutput(); } },
    btnCopyLua: { onclick: async () => { try{await navigator.clipboard.writeText(renderLuaCode());toast("Copied Lua code");}catch{const ta=vanElement("textarea");ta.value=renderLuaCode();van.add(document.body,ta);ta.select();document.execCommand("copy");ta.remove();toast("Copied Lua code");} } },
    btnDownloadLua: { onclick: () => { const blob=new Blob([renderLuaCode()],{type:"text/plain;charset=utf-8"}),url=URL.createObjectURL(blob),a=vanElement("a");a.href=url;a.download=`${(state.luaCmdName||"luanti_plan").replace(/[^a-zA-Z0-9_-]/g,"")}.lua`;a.click();URL.revokeObjectURL(url);toast("Downloaded Lua file"); } },
    gridCanvas: { oncontextmenu: onGridContextMenu, onpointerdown: onGridPointerDown, onpointermove: onGridPointerMove, onpointercancel: onGridPointerCancel, onwheel: onGridWheel },
    preview3DCanvas: { onpointerdown: onPreviewPointerDown, onpointermove: onPreviewPointerMove, onpointerup: onPreviewPointerUp, onwheel: onPreviewWheel },
    "angle:iso": { onclick: () => setCameraAngle("iso") },
    "angle:front": { onclick: () => setCameraAngle("front") },
    "angle:east": { onclick: () => setCameraAngle("east") },
    "angle:top": { onclick: () => setCameraAngle("top") },
  };
}

function onGridContextMenu(e: MouseEvent): void { e.preventDefault(); }
function onGridPointerDown(e: PointerEvent): void {
  const p=pointerPos(gridCanvas,e);
  if(e.button===1||e.button===2||interaction.space){interaction.mode="pan";interaction.panX=cam2D.panX;interaction.panY=cam2D.panY;interaction.startX=p.x;interaction.startZ=p.y;gridCanvas.classList.add("canvas-grabbing");return;}
  const q=screenToGrid(p.x,p.y);if(q.x<0||q.z<0||q.x>=state.gridSize||q.z>=state.gridSize)return;
  const currentTool=toolRegistry.get(state.tool);if(!activeLayer()||!currentTool)return;
  const hit=shapeAt(q),context=lifecycleContext(q,q,hit?.id||null,e.shiftKey||e.ctrlKey||e.metaKey),action=currentTool.start(context);
  if(currentTool.interaction==="drag"){
    activeToolGesture={tool:currentTool,start:q,current:q};interaction.mode="tool";interaction.startX=q.x;interaction.startZ=q.z;interaction.currX=q.x;interaction.currZ=q.z;
    applyToolAction(action,q);draw2D();return;
  }
  applyToolAction(action,q);
}
function onGridPointerMove(e: PointerEvent): void {
  const p=pointerPos(gridCanvas,e);
  if(interaction.mode==="pan"){cam2D.panX=interaction.panX+(p.x-interaction.startX);cam2D.panY=interaction.panY+(p.y-interaction.startZ);draw2D();return;}
  const q=screenToGrid(p.x,p.y),x=Math.max(0,Math.min(state.gridSize-1,q.x)),z=Math.max(0,Math.min(state.gridSize-1,q.z));
  $("coordReadout").textContent=`X: ${x}, Z: ${z}`;
  if(interaction.mode==="tool"&&activeToolGesture){const session=activeToolGesture;session.current={x,z};interaction.currX=x;interaction.currZ=z;const action=session.tool.update(lifecycleContext(session.start,session.current));applyToolAction(action,session.current);updateToolReadout(toolPreview,x,z);draw2D();}
  else if(interaction.mode==="move"){const layer=activeLayer(),originals=interaction.moveOrig,dx=x-interaction.startX,dz=z-interaction.startZ;if(Array.isArray(originals)){for(const {id:shapeId,shape:orig} of originals){const shape=layer?.shapes.find(v=>v.id===shapeId);if(!shape)continue;if(shape.type==="circle"){shape.cx=orig.cx+dx;shape.cz=orig.cz+dz;}else if(shape.type==="step"){shape.x=orig.x+dx;shape.z=orig.z+dz;}else{shape.x1=orig.x1+dx;shape.x2=orig.x2+dx;shape.z1=orig.z1+dz;shape.z2=orig.z2+dz;}}draw2D();renderLuaOutput();}}
}
function cancelGridGesture(): void {
  if(activeToolGesture){const session=activeToolGesture;session.tool.cancel(lifecycleContext(session.start,session.current));activeToolGesture=null;toolPreview=null;}
  else if(interaction.mode==="move"&&Array.isArray(interaction.moveOrig)){
    const layer=activeLayer();
    for(const {id:shapeId,shape} of interaction.moveOrig){const index=layer?.shapes.findIndex(item=>item.id===shapeId)??-1;if(index>=0)layer.shapes[index]=structuredClone(shape);}
    saveToStorage();renderAll();
  } else if(interaction.mode==="pan"){cam2D.panX=interaction.panX;cam2D.panY=interaction.panY;}
  interaction.mode=null;interaction.moveOrig=null;$("dimReadout").textContent="";gridCanvas.classList.remove("canvas-grabbing");draw2D();
}
function onGridPointerCancel(_e: PointerEvent): void { cancelGridGesture(); }
function onGridWheel(e: WheelEvent): void { e.preventDefault();cam2D.zoom=Math.max(.4,Math.min(12,cam2D.zoom*(e.deltaY<0?1.12:.9)));$("zoomReadout").textContent=`${Math.round(cam2D.zoom*100)}%`;draw2D(); }
function onPreviewPointerDown(e: PointerEvent): void { cam3D.drag=true;cam3D.moved=false;cam3D.downX=cam3D.lastX=e.clientX;cam3D.downY=cam3D.lastY=e.clientY;preview3DCanvas.setPointerCapture?.(e.pointerId); }
function onPreviewPointerMove(e: PointerEvent): void { if(!cam3D.drag)return;if(Math.hypot(e.clientX-cam3D.downX,e.clientY-cam3D.downY)>4)cam3D.moved=true;cam3D.yaw+=(e.clientX-cam3D.lastX)*.01;cam3D.pitch=Math.max(.12,Math.min(1.5,cam3D.pitch+(e.clientY-cam3D.lastY)*.01));cam3D.lastX=e.clientX;cam3D.lastY=e.clientY;draw3D(); }
function onPreviewPointerUp(e: PointerEvent): void { const click=!cam3D.moved;cam3D.drag=false;if(!click)return;const r=preview3DCanvas.getBoundingClientRect(),hit=renderer3D.hitTest(e.clientX-r.left,e.clientY-r.top);if(hit){const layer=state.layers.find(l=>l.id===hit.layerId);if(layer){state.activeLayerId=layer.id;setShapeSelection([hit.shapeId],hit.shapeId);renderAll();toast(`Selected shape on ${layer.name}`);}} }
function onPreviewWheel(e: WheelEvent): void { e.preventDefault();cam3D.zoom=Math.max(.25,Math.min(5,cam3D.zoom*(e.deltaY<0?1.12:.9)));draw3D(); }

mountToolGrid();
// Only window-scoped release, shortcut, resize, and startup events live here.
window.addEventListener("pointerup",()=>{if(interaction.mode==="tool"&&activeToolGesture){const session=activeToolGesture,action=session.tool.finish(lifecycleContext(session.start,session.current));activeToolGesture=null;toolPreview=null;applyToolAction(action,session.current);if(action.type!=="commit")draw2D();$("dimReadout").textContent="";}else if(interaction.mode==="move"){saveToStorage();renderer3D.invalidate();draw3D();}interaction.mode=null;gridCanvas.classList.remove("canvas-grabbing");});
window.addEventListener("keydown",e=>{if(["INPUT","TEXTAREA","SELECT"].includes((e.target as HTMLElement)?.tagName)||state.tool!=="step"||e.key.toLowerCase()!=="r")return;e.preventDefault();const order=["+x","+z","-x","-z"],index=order.indexOf(state.stepFacing);updateStepFacing(order[(index+1)%order.length]);});
window.addEventListener("keydown",e=>{if(["INPUT","TEXTAREA","SELECT"].includes((e.target as HTMLElement)?.tagName))return;if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();undo();}if(e.key===" "){interaction.space=true;gridCanvas.classList.add("canvas-grab");}});
window.addEventListener("keyup",e=>{if(e.key===" "){interaction.space=false;gridCanvas.classList.remove("canvas-grab");}});
window.addEventListener("resize",()=>{draw2D();draw3D();});
window.addEventListener("load",()=>{if(!loadFromStorage())loadExampleTower();else renderAll();if(window.innerWidth>=1024)setViewMode("split");else draw2D();});
