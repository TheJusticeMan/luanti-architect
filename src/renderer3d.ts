/* Chunked, cached surface renderer for Luanti block plans. */
import type { ShapeCell } from "./geometry.js";

export interface RendererShape {
  id: string;
  type: string;
  node: string;
  [key: string]: unknown;
}
export interface RendererLayer {
  id: string;
  startY: number;
  height: number;
  visible?: boolean;
  shapes: RendererShape[];
}
export interface RendererProject { gridSize: number; layers: RendererLayer[] }
export interface RendererCamera { yaw: number; pitch: number; zoom: number }
export interface RendererBlock { node: string; color?: string }
export interface RendererHit { layerId: string; shapeId: string }
export interface RendererStats {
  voxels: number;
  faces: number;
  drawn: number;
  buildMs: number;
  drawMs: number;
  buildCount: number;
  cachedFaces: number;
  sampled: boolean;
}
export interface RendererOptions {
  canvas: HTMLCanvasElement;
  getProject: () => RendererProject;
  getShapeCells: (shape: RendererShape) => ShapeCell[];
  resolveBlock: (ref: string, x: number, y: number, z: number, isStair?: boolean) => RendererBlock;
  onStats?: (stats: RendererStats) => void;
  onStatus?: (message: string) => void;
}
export interface RendererHandle {
  invalidate(): void;
  render(camera: RendererCamera): void;
  hitTest(x: number, y: number): RendererHit | null;
  stats(): RendererStats;
}
interface Face {
  x: number; y: number; z: number; side: number; color: string;
  shape: RendererHit | null; depth: number; screen: Float32Array;
}
interface Chunk {
  cx: number; cy: number; cz: number;
  blocks: Uint16Array; metadata: Uint32Array; faces: Face[];
}
interface SceneCache {
  version: number; grid: number; minY: number; maxY: number; chunks: Chunk[];
  voxels: number; faces: number; cachedFaces: number; sampled: boolean; buildMs: number;
}

  const CHUNK = 16;
  const CELLS_PER_CHUNK = CHUNK ** 3;
  const MAX_PLACEMENTS = 8_000_000;
  const MAX_CACHED_FACES = 300_000;
  const MAX_OUTLINED_FACES = 45_000;
  const FACE_VERTICES = [
    [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], // +X
    [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]], // -X
    [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], // +Y
    [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]], // -Y
    [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]], // +Z
    [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]], // -Z
  ];
  const NEIGHBORS = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0],
    [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ];
  const STALE = Symbol("stale scene");

export function createRenderer({ canvas, getProject, getShapeCells, resolveBlock, onStats, onStatus }: RendererOptions): RendererHandle {
    const ctx = canvas.getContext("2d");
    let revision = 0;
    let building = false;
    let cache: SceneCache | null = null;
    let visibleFaces: Face[] = [];
    let lastCamera: RendererCamera | null = null;
    let latestStats: Omit<RendererStats, "cachedFaces" | "sampled"> = { voxels: 0, faces: 0, drawn: 0, buildMs: 0, drawMs: 0, buildCount: 0 };

    function invalidate() {
      revision++;
      onStatus?.("Updating surface cache…");
      scheduleBuild();
    }

    function makeChunk(cx: number, cy: number, cz: number): Chunk {
      return {
        cx, cy, cz,
        blocks: new Uint16Array(CELLS_PER_CHUNK),
        metadata: new Uint32Array(CELLS_PER_CHUNK),
        faces: [] as Face[],
      };
    }

    function tint(hex, delta) {
      const raw = hex.replace("#", "");
      const r = Math.max(0, Math.min(255, parseInt(raw.slice(0, 2), 16) + delta));
      const g = Math.max(0, Math.min(255, parseInt(raw.slice(2, 4), 16) + delta));
      const b = Math.max(0, Math.min(255, parseInt(raw.slice(4, 6), 16) + delta));
      return `rgb(${r},${g},${b})`;
    }

    function chunkKey(cx, cy, cz, nx, nz, minChunkY) {
      return ((cy - minChunkY) * nz + cz) * nx + cx;
    }

    function blockIndex(x, y, z) {
      return (y & 15) * 256 + (z & 15) * 16 + (x & 15);
    }

    async function buildScene(targetRevision: number): Promise<SceneCache> {
      const started = performance.now();
      const project = getProject();
      const grid = Math.max(1, Math.min(128, Number(project.gridSize) || 32));
      const layers = project.layers.filter((layer) => layer.visible !== false);
      if (!layers.length) {
        return { version: targetRevision, grid, minY: 0, maxY: 1, chunks: [], voxels: 0, faces: 0, cachedFaces: 0, sampled: false, buildMs: performance.now() - started };
      }

      let minY = Infinity;
      let maxY = -Infinity;
      let placementEstimate = 0;
      const prepared = [];
      for (const layer of layers) {
        const y0 = Math.round(Number(layer.startY) || 0);
        const height = Math.max(1, Math.min(2048, Math.round(Number(layer.height) || 1)));
        minY = Math.min(minY, y0);
        maxY = Math.max(maxY, y0 + height - 1);
        for (const shape of layer.shapes || []) {
          const cells = getShapeCells(shape), isSlope = ["stairs", "step", "roof"].includes(shape.type);
          placementEstimate += cells.length * (isSlope ? 1 : height);
          if (isSlope) {
            const topOffset = cells.reduce((max, cell) => Math.max(max, Number(cell[2]) || 0), 0);
            maxY = Math.max(maxY, y0 + topOffset);
          }
          prepared.push({ layer, shape, cells, y0, height, isSlope });
          if (placementEstimate > MAX_PLACEMENTS) {
            throw Error(`Preview limit: ${placementEstimate.toLocaleString()} planned placements exceeds ${MAX_PLACEMENTS.toLocaleString()}. Reduce layer heights or split the plan.`);
          }
        }
      }
      if (!Number.isFinite(minY)) minY = 0;
      if (!Number.isFinite(maxY)) maxY = 1;

      const nx = Math.ceil(grid / CHUNK);
      const nz = nx;
      const minChunkY = Math.floor(minY / CHUNK);
      const chunks = new Map<number, Chunk>();
      const materialIds = new Map<string, number>();
      const colors = [""];
      const metadata: Array<RendererHit | null> = [null];
      let voxels = 0;
      let work = 0;

      const getChunk = (x: number, y: number, z: number, create: boolean): Chunk | undefined => {
        const cx = x >> 4;
        const cy = Math.floor(y / CHUNK);
        const cz = z >> 4;
        const key = chunkKey(cx, cy, cz, nx, nz, minChunkY);
        let chunk = chunks.get(key);
        if (!chunk && create) {
          chunk = makeChunk(cx, cy, cz);
          chunks.set(key, chunk);
        }
        return chunk;
      };
      const yieldBuild = async (): Promise<void> => {
        work = 0;
        onStatus?.(`Building preview · ${voxels.toLocaleString()} blocks indexed…`);
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (revision !== targetRevision) throw STALE;
      };

      for (const entry of prepared) {
        const { layer, shape, cells, y0, height, isSlope } = entry;
        const metaId = metadata.length;
        metadata.push({ layerId: layer.id, shapeId: shape.id });
        const stamp = (x, y, z, isStair?: boolean) => {
          if (x < 0 || z < 0 || x >= grid || z >= grid) return false;
          const chunk = getChunk(x, y, z, shape.node !== "air" && shape.node !== "skip");
          if (!chunk) return false;
          const index = blockIndex(x, y, z);
          const oldId = chunk.blocks[index];
          const resolved = resolveBlock(shape.node, x, y, z, isStair);
          if (!resolved || resolved.node === "skip") return false;
          if (resolved.node === "air") {
            if (oldId) {
              chunk.blocks[index] = 0;
              chunk.metadata[index] = 0;
              voxels--;
            }
          } else {
            const color = resolved.color || "#78828c";
            let material = materialIds.get(color);
            if (material === undefined) {
              material = colors.length;
              if (material >= 65_535) throw Error("Preview supports at most 65,534 unique block colors.");
              materialIds.set(color, material);
              colors.push(color);
            }
            chunk.blocks[index] = material;
            chunk.metadata[index] = metaId;
            if (!oldId) voxels++;
          }
          return ++work >= 24_000;
        };
        if (isSlope) {
          for (const [x, z, yOffset, , isStair] of cells) if (stamp(x, y0 + (Number(yOffset) || 0), z, isStair !== false)) await yieldBuild();
        } else {
          for (let y = y0; y < y0 + height; y++) for (const [x, z] of cells) if (stamp(x, y, z)) await yieldBuild();
        }
      }

      const blockAt = (x, y, z) => {
        if (x < 0 || z < 0 || x >= grid || z >= grid) return 0;
        const chunk = getChunk(x, y, z, false);
        return chunk ? chunk.blocks[blockIndex(x, y, z)] : 0;
      };
      let surfaceCount = 0;
      for (const chunk of chunks.values()) {
        for (let index = 0; index < CELLS_PER_CHUNK; index++) {
          if (!chunk.blocks[index]) continue;
          const lx = index & 15;
          const lz = (index >> 4) & 15;
          const ly = index >> 8;
          const x = chunk.cx * CHUNK + lx;
          const y = chunk.cy * CHUNK + ly;
          const z = chunk.cz * CHUNK + lz;
          for (const [dx, dy, dz] of NEIGHBORS) {
            if (!blockAt(x + dx, y + dy, z + dz)) surfaceCount++;
          }
          if (++work >= 24_000) await yieldBuild();
        }
      }

      const stride = Math.max(1, Math.ceil(surfaceCount / MAX_CACHED_FACES));
      let faceOrdinal = 0;
      let cachedFaces = 0;
      for (const chunk of chunks.values()) {
        for (let index = 0; index < CELLS_PER_CHUNK; index++) {
          const material = chunk.blocks[index];
          if (!material) continue;
          const lx = index & 15;
          const lz = (index >> 4) & 15;
          const ly = index >> 8;
          const x = chunk.cx * CHUNK + lx;
          const y = chunk.cy * CHUNK + ly;
          const z = chunk.cz * CHUNK + lz;
          for (let side = 0; side < NEIGHBORS.length; side++) {
            const [dx, dy, dz] = NEIGHBORS[side];
            if (blockAt(x + dx, y + dy, z + dz)) continue;
            const ordinal = faceOrdinal++;
            if (ordinal % stride !== 0) continue;
            const delta = side === 2 ? 18 : side === 3 ? -38 : side === 0 || side === 4 ? -25 : -12;
            const face = {
              x, y, z, side,
              color: tint(colors[material], delta),
              shape: metadata[chunk.metadata[index]],
              depth: 0,
              screen: new Float32Array(8),
            };
            chunk.faces.push(face);
            cachedFaces++;
          }
          if (++work >= 24_000) await yieldBuild();
        }
      }
      if (revision !== targetRevision) throw STALE;
      const result = {
        version: targetRevision,
        grid,
        minY,
        maxY: maxY + 1,
        chunks: [...chunks.values()].filter((chunk) => chunk.faces.length),
        voxels,
        faces: surfaceCount,
        cachedFaces,
        sampled: stride > 1,
        buildMs: performance.now() - started,
      };
      return result;
    }

    function scheduleBuild() {
      if (building || (cache && cache.version === revision)) return;
      building = true;
      const target = revision;
      setTimeout(async () => {
        try {
          const next = await buildScene(target);
          if (target !== revision) return;
          cache = next;
          latestStats = { ...latestStats, voxels: next.voxels, faces: next.faces, buildMs: next.buildMs, drawn: 0, buildCount: latestStats.buildCount + 1 };
          onStatus?.(next.sampled ? "Preview is using reduced face detail for this very large scene." : "");
          onStats?.({ ...latestStats, cachedFaces: next.cachedFaces, sampled: next.sampled });
        } catch (error) {
          if (error !== STALE) {
            onStatus?.(error instanceof Error ? error.message : String(error));
          }
        } finally {
          building = false;
          if (revision !== target) scheduleBuild();
          else if (lastCamera) render(lastCamera);
        }
      }, 0);
    }

    function transform(x: number, y: number, z: number, camera: RendererCamera, grid: number, minY: number, maxY: number) {
      const dx = x - grid / 2;
      const dz = z - grid / 2;
      const dy = y - (minY + maxY) / 2;
      const cy = Math.cos(camera.yaw);
      const sy = Math.sin(camera.yaw);
      const cp = Math.cos(camera.pitch);
      const sp = Math.sin(camera.pitch);
      const rx = dx * cy - dz * sy;
      const rz = dx * sy + dz * cy;
      return { x: rx, y: dy * cp - rz * sp, depth: dy * sp + rz * cp };
    }

    function render(camera: RendererCamera): void {
      lastCamera = camera;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#090d13";
      ctx.fillRect(0, 0, rect.width, rect.height);
      if ((!cache || cache.version !== revision) && !building) scheduleBuild();
      if (!cache) {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "12px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Preparing optimized surface preview…", rect.width / 2, rect.height / 2);
        visibleFaces = [];
        return;
      }

      const started = performance.now();
      const grid = cache.grid;
      const maxY = cache.maxY;
      const minY = cache.minY;
      const projectedBounds = [];
      for (const x of [0, grid]) for (const y of [minY, maxY]) for (const z of [0, grid]) {
        projectedBounds.push(transform(x, y, z, camera, grid, minY, maxY));
      }
      const minPX = Math.min(...projectedBounds.map((p) => p.x));
      const maxPX = Math.max(...projectedBounds.map((p) => p.x));
      const minPY = Math.min(...projectedBounds.map((p) => p.y));
      const maxPY = Math.max(...projectedBounds.map((p) => p.y));
      const fit = Math.min((rect.width - 40) / Math.max(1, maxPX - minPX), (rect.height - 48) / Math.max(1, maxPY - minPY));
      const scale = Math.max(0.02, fit) * Math.max(0.2, Math.min(5, camera.zoom));
      const originX = rect.width / 2 - ((minPX + maxPX) / 2) * scale;
      const originY = rect.height / 2 + ((minPY + maxPY) / 2) * scale + 6;
      const project = (x: number, y: number, z: number) => {
        const p = transform(x, y, z, camera, grid, minY, maxY);
        return { x: originX + p.x * scale, y: originY - p.y * scale, depth: p.depth };
      };
      const visible = [];
      const margin = 24;
      for (const chunk of cache.chunks) {
        const x0 = chunk.cx * CHUNK;
        const x1 = Math.min(grid, x0 + CHUNK);
        const y0 = chunk.cy * CHUNK;
        const y1 = y0 + CHUNK;
        const z0 = chunk.cz * CHUNK;
        const z1 = Math.min(grid, z0 + CHUNK);
        let cMinX = Infinity, cMinY = Infinity, cMaxX = -Infinity, cMaxY = -Infinity;
        for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
          const p = project(x, y, z);
          cMinX = Math.min(cMinX, p.x); cMaxX = Math.max(cMaxX, p.x);
          cMinY = Math.min(cMinY, p.y); cMaxY = Math.max(cMaxY, p.y);
        }
        if (cMaxX < -margin || cMinX > rect.width + margin || cMaxY < -margin || cMinY > rect.height + margin) continue;
        for (const face of chunk.faces) {
          const vertices = FACE_VERTICES[face.side];
          const screen = face.screen;
          let minX = Infinity, minYFace = Infinity, maxX = -Infinity, maxYFace = -Infinity, depth = 0;
          for (let i = 0; i < 4; i++) {
            const v = vertices[i];
            const p = project(face.x + v[0], face.y + v[1], face.z + v[2]);
            screen[i * 2] = p.x;
            screen[i * 2 + 1] = p.y;
            minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
            minYFace = Math.min(minYFace, p.y); maxYFace = Math.max(maxYFace, p.y);
            depth += p.depth * 0.25;
          }
          if (maxX < -margin || minX > rect.width + margin || maxYFace < -margin || minYFace > rect.height + margin) continue;
          face.depth = depth;
          visible.push(face);
        }
      }
      visible.sort((a, b) => a.depth - b.depth);
      const outline = visible.length <= MAX_OUTLINED_FACES;
      ctx.lineWidth = 0.45;
      ctx.strokeStyle = "rgba(0,0,0,.24)";
      for (const face of visible) {
        const p = face.screen;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(p[2], p[3]);
        ctx.lineTo(p[4], p[5]);
        ctx.lineTo(p[6], p[7]);
        ctx.closePath();
        ctx.fillStyle = face.color;
        ctx.fill();
        if (outline) ctx.stroke();
      }
      visibleFaces = visible;
      latestStats = { ...latestStats, voxels: cache.voxels, faces: cache.faces, drawn: visible.length, buildMs: cache.buildMs, drawMs: performance.now() - started };
      onStats?.({ ...latestStats, cachedFaces: cache.cachedFaces, sampled: cache.sampled });
    }

    function hitTest(px: number, py: number): RendererHit | null {
      for (let i = visibleFaces.length - 1; i >= 0; i--) {
        const face = visibleFaces[i];
        const p = face.screen;
        let inside = false;
        for (let a = 0, b = 3; a < 4; b = a++) {
          const ax = p[a * 2], ay = p[a * 2 + 1];
          const bx = p[b * 2], by = p[b * 2 + 1];
          if ((ay > py) !== (by > py) && px < ((bx - ax) * (py - ay)) / ((by - ay) || 1e-9) + ax) inside = !inside;
        }
        if (inside && face.shape) return face.shape;
      }
      return null;
    }

    return {
      invalidate,
      render,
      hitTest,
      stats: (): RendererStats => ({ ...latestStats, cachedFaces: cache?.cachedFaces || 0, sampled: cache?.sampled || false }),
    };
}
