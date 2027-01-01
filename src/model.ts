import type { Facing } from "./tools.js";

export interface NodeDefinition {
  name: string;
  label?: string;
  color?: string;
  internal?: boolean;
}

export interface MixEntry {
  node: string;
  weight: number;
  color?: string;
}

export interface NoiseMix {
  id: string;
  name: string;
  seed: number;
  scale: number;
  type: "hash" | "value3d";
  entries: MixEntry[];
}

/** Serializable v1 shape descriptors; geometry stays compact in saved plans. */
export interface ShapeDescriptor {
  id: string;
  type: "rect" | "circle" | "line" | "stairs" | "step" | "roof" | string;
  node: string;
  [key: string]: any;
}

export interface ProjectLayer {
  id: string;
  name: string;
  startY: number;
  height: number;
  visible: boolean;
  groupId?: string | null;
  shapes: ShapeDescriptor[];
}

export interface LayerGroup {
  id: string;
  name: string;
  collapsed: boolean;
}

export interface EditorState {
  gridSize: number;
  tool: string;
  activeNode: string;
  stepFacing: Facing;
  stepWidth: number;
  roofWidth: number;
  roofRise: number;
  roofRun: number;
  nodes: NodeDefinition[];
  mixes: NoiseMix[];
  useGlobalSeed: boolean;
  globalSeed: number;
  onionSkin: boolean;
  onionMode: "below" | "all";
  viewMode: "2d" | "split" | "3d";
  luaMethod: "set_node" | "voxelmanip";
  luaIncludeCmd: boolean;
  luaCmdName: string;
  layers: ProjectLayer[];
  groups: LayerGroup[];
  activeLayerId: string | null;
  selectedShapeId: string | null;
  selectedShapeIds: string[];
}
