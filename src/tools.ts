export type Facing = "+x" | "-x" | "+z" | "-z";
export interface GridPoint { x: number; z: number }

export type ToolShape =
  | { id?: string; type: "rect"; hollow: boolean; x1: number; z1: number; x2: number; z2: number; node: string }
  | { id?: string; type: "circle"; hollow: boolean; cx: number; cz: number; r: number; node: string }
  | { id?: string; type: "line"; x1: number; z1: number; x2: number; z2: number; node: string }
  | { id?: string; type: "stairs"; x1: number; z1: number; x2: number; z2: number; node: string; facing: Facing }
  | { id?: string; type: "step"; x: number; z: number; width: number; node: string; facing: Facing }
  | { id?: string; type: "roof"; x1: number; z1: number; x2: number; z2: number; width: number; rise: number; run: number; node: string };

export interface ToolSettings {
  activeNode: string;
  stepFacing: Facing;
  stepWidth: number;
  roofWidth: number;
  roofRise: number;
  roofRun: number;
  stairsNodeFor(node: string): string;
}

export type ToolInteraction = "drag" | "click" | "select" | "erase";

export interface ToolLifecycleContext {
  settings: ToolSettings;
  start: GridPoint;
  point: GridPoint;
  hitShapeId?: string | null;
  additive?: boolean;
}

export type ToolAction =
  | { type: "preview"; shape: ToolShape | null }
  | { type: "commit"; shape: ToolShape }
  | { type: "erase"; shapeId: string | null }
  | { type: "select"; shapeId: string | null; additive: boolean }
  | { type: "none" };

const NO_TOOL_ACTION: ToolAction = { type: "none" };

/** Shared gesture lifecycle. Editors apply returned actions and own project state. */
export abstract class BaseTool {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly interaction: ToolInteraction;
  readonly title: string = "";

  buildShape(_settings: ToolSettings, _start: GridPoint, _end: GridPoint): ToolShape | null {
    return null;
  }

  start(context: ToolLifecycleContext): ToolAction {
    if (this.interaction === "drag") return { type: "preview", shape: this.buildShape(context.settings, context.start, context.point) };
    if (this.interaction === "click") {
      const shape = this.buildShape(context.settings, context.point, context.point);
      return shape ? { type: "commit", shape } : NO_TOOL_ACTION;
    }
    if (this.interaction === "erase") return { type: "erase", shapeId: context.hitShapeId ?? null };
    if (this.interaction === "select") return { type: "select", shapeId: context.hitShapeId ?? null, additive: Boolean(context.additive) };
    return NO_TOOL_ACTION;
  }

  update(context: ToolLifecycleContext): ToolAction {
    if (this.interaction !== "drag") return NO_TOOL_ACTION;
    return { type: "preview", shape: this.buildShape(context.settings, context.start, context.point) };
  }

  finish(context: ToolLifecycleContext): ToolAction {
    if (this.interaction !== "drag") return NO_TOOL_ACTION;
    const shape = this.buildShape(context.settings, context.start, context.point);
    return shape ? { type: "commit", shape } : NO_TOOL_ACTION;
  }

  cancel(_context: ToolLifecycleContext): ToolAction { return NO_TOOL_ACTION; }
}

abstract class DragTool extends BaseTool {
  readonly interaction = "drag" as const;
}

abstract class ClickTool extends BaseTool {
  readonly interaction = "click" as const;
  buildShape(settings: ToolSettings, _start: GridPoint, point: GridPoint): ToolShape | null {
    return this.buildClickShape(settings, point);
  }
  protected abstract buildClickShape(settings: ToolSettings, point: GridPoint): ToolShape | null;
}

class FilledRectangleTool extends DragTool {
  readonly id = "rect-filled";
  readonly label = "Fill Rect";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    return { type: "rect", hollow: false, x1: start.x, z1: start.z, x2: end.x, z2: end.z, node: settings.activeNode };
  }
}

class WallRectangleTool extends DragTool {
  readonly id = "rect-hollow";
  readonly label = "Wall Rect";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    return { type: "rect", hollow: true, x1: start.x, z1: start.z, x2: end.x, z2: end.z, node: settings.activeNode };
  }
}

class FilledCircleTool extends DragTool {
  readonly id = "circle-filled";
  readonly label = "Fill Circle";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    return { type: "circle", hollow: false, cx: start.x, cz: start.z, r: Math.round(Math.hypot(end.x - start.x, end.z - start.z)), node: settings.activeNode };
  }
}

class RingWallTool extends DragTool {
  readonly id = "circle-hollow";
  readonly label = "Ring Wall";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    return { type: "circle", hollow: true, cx: start.x, cz: start.z, r: Math.round(Math.hypot(end.x - start.x, end.z - start.z)), node: settings.activeNode };
  }
}

class LineTool extends DragTool {
  readonly id = "line";
  readonly label = "Line";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    return { type: "line", x1: start.x, z1: start.z, x2: end.x, z2: end.z, node: settings.activeNode };
  }
}

class StairRunTool extends DragTool {
  readonly id = "stairs";
  readonly label = "Stairs";
  readonly title = "Drag low to high; uses matching stair blocks when available, solid-block steps otherwise";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    const moveX = Math.abs(end.x - start.x) >= Math.abs(end.z - start.z);
    const x2 = moveX ? end.x : start.x;
    const z2 = moveX ? start.z : end.z;
    const dx = x2 - start.x;
    const dz = z2 - start.z;
    const facing: Facing = dx > 0 ? "+x" : dx < 0 ? "-x" : dz > 0 ? "+z" : "-z";
    return { type: "stairs", x1: start.x, z1: start.z, x2, z2, node: settings.stairsNodeFor(settings.activeNode), facing };
  }
}

class SingleStepTool extends ClickTool {
  readonly id = "step";
  readonly label = "Single Step";
  readonly title = "Click to place a stair at the selected width and facing";
  protected buildClickShape(settings: ToolSettings, point: GridPoint): ToolShape {
    return { type: "step", x: point.x, z: point.z, width: settings.stepWidth, node: settings.stairsNodeFor(settings.activeNode), facing: settings.stepFacing };
  }
}

class RoofTool extends DragTool {
  readonly id = "roof";
  readonly label = "Roof";
  readonly title = "Drag from low eave uphill to ridge; width extends sideways and steep pitches fill skipped levels with full blocks";
  buildShape(settings: ToolSettings, start: GridPoint, end: GridPoint): ToolShape {
    const moveX = Math.abs(end.x - start.x) >= Math.abs(end.z - start.z);
    return {
      type: "roof",
      x1: start.x,
      z1: start.z,
      x2: moveX ? end.x : start.x,
      z2: moveX ? start.z : end.z,
      width: settings.roofWidth,
      rise: settings.roofRise,
      run: settings.roofRun,
      node: settings.stairsNodeFor(settings.activeNode),
    };
  }
}

class BlockTool extends ClickTool {
  readonly id = "point";
  readonly label = "Block";
  protected buildClickShape(settings: ToolSettings, point: GridPoint): ToolShape {
    return { type: "rect", hollow: false, x1: point.x, z1: point.z, x2: point.x, z2: point.z, node: settings.activeNode };
  }
}

class SelectTool extends BaseTool {
  readonly id = "select";
  readonly label = "Select";
  readonly interaction = "select" as const;
  readonly title = "Click to select; Shift-click to add or remove pieces";
}

class EraserTool extends BaseTool {
  readonly id = "eraser";
  readonly label = "Erase";
  readonly interaction = "erase" as const;
}

export class ToolRegistry {
  private readonly byId = new Map<string, BaseTool>();

  register<T extends BaseTool>(tool: T): T {
    if (!/^[a-z][a-z0-9-]*$/.test(tool.id)) throw new Error(`Invalid tool id: ${tool.id}`);
    if (this.byId.has(tool.id)) throw new Error(`Duplicate tool id: ${tool.id}`);
    this.byId.set(tool.id, tool);
    return tool;
  }

  get(id: string): BaseTool | undefined { return this.byId.get(id); }
  all(): BaseTool[] { return [...this.byId.values()]; }
}

export function createBuiltinToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(new FilledRectangleTool());
  registry.register(new WallRectangleTool());
  registry.register(new FilledCircleTool());
  registry.register(new RingWallTool());
  registry.register(new LineTool());
  registry.register(new StairRunTool());
  registry.register(new SingleStepTool());
  registry.register(new RoofTool());
  registry.register(new BlockTool());
  registry.register(new SelectTool());
  registry.register(new EraserTool());
  return registry;
}
