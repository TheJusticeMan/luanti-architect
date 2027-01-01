import type { ShapeDescriptor } from "./model.js";
import type { Facing } from "./tools.js";

/** Canonical occupied cells: x, z, vertical offset, facing, use-stair-material. */
export type ShapeCell = [x: number, z: number, yOffset?: number, facing?: Facing, isStair?: boolean];

function facingFor(dx: number, dz: number): Facing {
  return dx > 0 ? "+x" : dx < 0 ? "-x" : dz > 0 ? "+z" : "-z";
}

function normalizeFacing(value: unknown, fallback: Facing): Facing {
  return value === "+x" || value === "-x" || value === "+z" || value === "-z" ? value : fallback;
}

function midpointCirclePoints(cx: number, cz: number, radius: number): ShapeCell[] {
  const points: ShapeCell[] = [];
  const seen = new Set<string>();
  const add = (x: number, z: number): void => {
    const key = `${x},${z}`;
    if (!seen.has(key)) {
      seen.add(key);
      points.push([x, z]);
    }
  };
  if (radius <= 0) return [[cx, cz]];
  let x = radius, z = 0, error = 1 - radius;
  while (x >= z) {
    for (const [dx, dz] of [[x,z],[z,x],[-z,x],[-x,z],[-x,-z],[-z,-x],[z,-x],[x,-z]]) add(cx + dx, cz + dz);
    z++;
    if (error < 0) error += 2 * z + 1;
    else {
      if (x >= z) for (const [dx, dz] of [[x,z],[z,x],[-z,x],[-x,z],[-x,-z],[-z,-x],[z,-x],[x,-z]]) add(cx + dx, cz + dz);
      x--;
      error += 2 * (z - x) + 1;
    }
  }
  return points;
}

export function nodeForCellRole(node: string, isStair: boolean | undefined | null, stairVariants: Record<string, string>, fullBlockVariants: Record<string, string>): string {
  if (isStair === true) return stairVariants[node] || node;
  if (isStair === false) return fullBlockVariants[node] || node;
  return node;
}

/** Expand compact project descriptors for 2D occupancy, preview, Run, and export. */
export function getShapeCells(shape: ShapeDescriptor, defaultFacing: Facing = "+x"): ShapeCell[] {
  const points: ShapeCell[] = [];
  if (shape.type === "stairs") {
    const dx = (Number(shape.x2) || 0) - (Number(shape.x1) || 0);
    const dz = (Number(shape.z2) || 0) - (Number(shape.z1) || 0);
    const moveX = Math.abs(dx) >= Math.abs(dz);
    const dirX = moveX ? Math.sign(dx) : 0;
    const dirZ = moveX ? 0 : Math.sign(dz);
    const steps = moveX ? Math.abs(dx) : Math.abs(dz);
    const facing = steps ? facingFor(dirX, dirZ) : normalizeFacing(shape.facing, defaultFacing);
    for (let i = 0; i <= steps; i++) points.push([(Number(shape.x1) || 0) + dirX * i, (Number(shape.z1) || 0) + dirZ * i, i, facing, true]);
  } else if (shape.type === "step") {
    const x = Math.round(Number(shape.x) || 0);
    const z = Math.round(Number(shape.z) || 0);
    const facing = normalizeFacing(shape.facing, defaultFacing);
    const width = Math.max(1, Math.min(128, Math.round(Number(shape.width) || 1)));
    const start = -Math.floor((width - 1) / 2);
    for (let w = 0; w < width; w++) {
      points.push([
        x + (["+z", "-z"].includes(facing) ? start + w : 0),
        z + (["+x", "-x"].includes(facing) ? start + w : 0),
        0,
        facing,
        true,
      ]);
    }
  } else if (shape.type === "roof") {
    const x1 = Math.round(Number(shape.x1) || 0);
    const z1 = Math.round(Number(shape.z1) || 0);
    const dx = (Number(shape.x2) || 0) - x1;
    const dz = (Number(shape.z2) || 0) - z1;
    const moveX = Math.abs(dx) >= Math.abs(dz);
    const dirX = moveX ? Math.sign(dx) : 0;
    const dirZ = moveX ? 0 : Math.sign(dz);
    const steps = moveX ? Math.abs(dx) : Math.abs(dz);
    const width = Math.max(1, Math.min(128, Math.round(Number(shape.width) || 1)));
    const rise = Math.max(1, Math.min(2, Math.round(Number(shape.rise) || 1)));
    const run = Math.max(1, Math.min(3, Math.round(Number(shape.run) || 1)));
    const facing = facingFor(dirX, dirZ);
    const roofCell = (i: number, w: number): [number, number] => [
      x1 + dirX * i + (moveX ? 0 : w),
      z1 + dirZ * i + (moveX ? w : 0),
    ];
    for (let i = 0; i <= steps; i++) {
      const yOffset = Math.floor(i * rise / run);
      for (let w = 0; w < width; w++) {
        const [x, z] = roofCell(i, w);
        points.push([x, z, yOffset, facing, true]);
      }
      if (i < steps) {
        const nextOffset = Math.floor((i + 1) * rise / run);
        for (let fill = yOffset + 1; fill < nextOffset; fill++) {
          for (let w = 0; w < width; w++) {
            const [x, z] = roofCell(i + 1, w);
            points.push([x, z, fill, undefined, false]);
          }
        }
      }
    }
  } else if (shape.type === "rect") {
    const minX = Math.min(shape.x1, shape.x2), maxX = Math.max(shape.x1, shape.x2);
    const minZ = Math.min(shape.z1, shape.z2), maxZ = Math.max(shape.z1, shape.z2);
    for (let z = minZ; z <= maxZ; z++) for (let x = minX; x <= maxX; x++) {
      if (!shape.hollow || x === minX || x === maxX || z === minZ || z === maxZ) points.push([x, z]);
    }
  } else if (shape.type === "circle") {
    if (shape.hollow) return midpointCirclePoints(shape.cx, shape.cz, shape.r);
    const radiusSquared = shape.r * shape.r;
    for (let z = -shape.r; z <= shape.r; z++) for (let x = -shape.r; x <= shape.r; x++) {
      if (x * x + z * z <= radiusSquared + shape.r * 0.45) points.push([shape.cx + x, shape.cz + z]);
    }
  } else if (shape.type === "line") {
    let x = shape.x1, z = shape.z1;
    const dx = Math.abs(shape.x2 - x), dz = Math.abs(shape.z2 - z);
    const sx = x < shape.x2 ? 1 : -1, sz = z < shape.z2 ? 1 : -1;
    let error = dx - dz;
    while (true) {
      points.push([x, z]);
      if (x === shape.x2 && z === shape.z2) break;
      const doubled = 2 * error;
      if (doubled > -dz) { error -= dz; x += sx; }
      if (doubled < dx) { error += dx; z += sz; }
    }
  }
  return points;
}


/** Lua generator for the same roof run and gap-fill cells as getShapeCells. */
export function roofRunLua(): string {
  return `  local function roof_run(x1,y,z1,x2,z2,node,width,rise,run)
    local dx,dz=x2-x1,z2-z1; width=math.max(1,math.floor(width or 1)); rise=math.max(1,math.floor(rise or 1)); run=math.max(1,math.floor(run or 1))
    local sx,sz,steps,wx,wz; if math.abs(dx)>=math.abs(dz) then sx=dx<0 and -1 or 1; sz=0; steps=math.abs(dx); wx,wz=0,1 else sx=0; sz=dz<0 and -1 or 1; steps=math.abs(dz); wx,wz=1,0 end
    local facing=math.abs(dx)>=math.abs(dz) and (sx>0 and "+x" or "-x") or (sz>0 and "+z" or "-z"); local p2=stair_facedir(facing)
    for i=0,steps do
      local offset=math.floor(i*rise/run)
      for w=0,width-1 do putMix(x1+sx*i+wx*w,y+offset,z1+sz*i+wz*w,node,p2,true) end
      if i<steps then
        local nextOffset=math.floor((i+1)*rise/run)
        for fill=offset+1,nextOffset-1 do for w=0,width-1 do putMix(x1+sx*(i+1)+wx*w,y+fill,z1+sz*(i+1)+wz*w,node,nil,false) end end
      end
    end
  end`;
}
