import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { getShapeCells, nodeForCellRole, roofRunLua } from "../dist/geometry-test.js";

const roof = (overrides = {}) => ({
  id: "roof",
  type: "roof",
  x1: 4,
  z1: 6,
  x2: 6,
  z2: 6,
  width: 2,
  rise: 2,
  run: 1,
  node: "stairs:stair_stonebrick",
  ...overrides,
});

test("2:1 roof fills skipped vertical offsets with full-block cells below the raised stair", () => {
  const cells = getShapeCells(roof());
  assert.deepEqual(cells, [
    [4, 6, 0, "+x", true], [4, 7, 0, "+x", true],
    [5, 6, 1, undefined, false], [5, 7, 1, undefined, false],
    [5, 6, 2, "+x", true], [5, 7, 2, "+x", true],
    [6, 6, 3, undefined, false], [6, 7, 3, undefined, false],
    [6, 6, 4, "+x", true], [6, 7, 4, "+x", true],
  ]);
});

test("roof fillers follow the drawn axis and do not reverse the low-eave origin", () => {
  const alongZ = getShapeCells(roof({ x1: 4, z1: 6, x2: 4, z2: 8, width: 2 }));
  assert.deepEqual(alongZ, [
    [4, 6, 0, "+z", true], [5, 6, 0, "+z", true],
    [4, 7, 1, undefined, false], [5, 7, 1, undefined, false],
    [4, 7, 2, "+z", true], [5, 7, 2, "+z", true],
    [4, 8, 3, undefined, false], [5, 8, 3, undefined, false],
    [4, 8, 4, "+z", true], [5, 8, 4, "+z", true],
  ]);

  const reversed = getShapeCells(roof({ x1: 4, x2: 2, width: 1 }));
  assert.deepEqual(reversed, [
    [4, 6, 0, "-x", true], [3, 6, 1, undefined, false],
    [3, 6, 2, "-x", true], [2, 6, 3, undefined, false],
    [2, 6, 4, "-x", true],
  ]);
});

test("1:1 and 2:3 roofs keep their existing cells without unnecessary fillers", () => {
  const oneToOne = getShapeCells(roof({ x1: 0, z1: 0, x2: 3, z2: 0, width: 1, rise: 1, run: 1 }));
  assert.deepEqual(oneToOne, [
    [0, 0, 0, "+x", true], [1, 0, 1, "+x", true],
    [2, 0, 2, "+x", true], [3, 0, 3, "+x", true],
  ]);

  const twoToThree = getShapeCells(roof({ x1: 0, z1: 0, x2: 3, z2: 0, width: 1, rise: 2, run: 3 }));
  assert.deepEqual(twoToThree, [
    [0, 0, 0, "+x", true], [1, 0, 0, "+x", true],
    [2, 0, 1, "+x", true], [3, 0, 2, "+x", true],
  ]);
});

test("cell material roles map roof surfaces to stairs and fillers back to full blocks", () => {
  const stairs = { "default:stonebrick": "stairs:stair_stonebrick" };
  const fullBlocks = { "stairs:stair_stonebrick": "default:stonebrick" };
  assert.equal(nodeForCellRole("default:stonebrick", true, stairs, fullBlocks), "stairs:stair_stonebrick");
  assert.equal(nodeForCellRole("stairs:stair_stonebrick", false, stairs, fullBlocks), "default:stonebrick");
  assert.equal(nodeForCellRole("default:stone", true, stairs, fullBlocks), "default:stone");
  assert.equal(nodeForCellRole("stairs:stair_stonebrick", undefined, stairs, fullBlocks), "stairs:stair_stonebrick");
});

const hasLua = spawnSync("lua", ["-v"], { encoding: "utf8" }).status === 0 && spawnSync("luac", ["-v"], { encoding: "utf8" }).status === 0;
test("Lua roof helper emits stair profiles and mapped full-block fillers for direct and mixed materials", { skip: !hasLua }, () => {
  const lua = [
    'local STAIR_VARIANTS={ ["default:stonebrick"]="stairs:stair_stonebrick" }',
    'local FULL_BLOCK_VARIANTS={ ["stairs:stair_stonebrick"]="default:stonebrick" }',
    'local MIXES={ roofmix="default:stonebrick" }',
    "local placements={}",
    `local function putMix(x,y,z,node,param2,asStair)
  if node:sub(1,4)=="mix:" then node=MIXES[node:sub(5)] end
  if asStair==true then local mapped=STAIR_VARIANTS[node];if mapped then node=mapped elseif not node:find(":stair_",1,true) then param2=nil end
  elseif asStair==false then node=FULL_BLOCK_VARIANTS[node] or node;param2=nil end
  placements[#placements+1]={x=x,y=y,z=z,node=node,param2=param2,asStair=asStair}
end`,
    "local function stair_facedir(direction) return direction end",
    roofRunLua(),
    'roof_run(4,3,6,6,6,"stairs:stair_stonebrick",2,2,1)',
    'roof_run(8,3,4,8,6,"mix:roofmix",2,2,1)',
    'for _,p in ipairs(placements) do print(table.concat({tostring(p.x),tostring(p.y),tostring(p.z),p.node,p.param2 or "-",tostring(p.asStair)},",")) end',
  ].join("\n");
  const syntax = spawnSync("luac", ["-p", "-"], { input: lua, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  const execution = spawnSync("lua", ["-"], { input: lua, encoding: "utf8" });
  assert.equal(execution.status, 0, execution.stderr);
  const expected = [
    "4,3,6,stairs:stair_stonebrick,+x,true", "4,3,7,stairs:stair_stonebrick,+x,true",
    "5,4,6,default:stonebrick,-,false", "5,4,7,default:stonebrick,-,false",
    "5,5,6,stairs:stair_stonebrick,+x,true", "5,5,7,stairs:stair_stonebrick,+x,true",
    "6,6,6,default:stonebrick,-,false", "6,6,7,default:stonebrick,-,false",
    "6,7,6,stairs:stair_stonebrick,+x,true", "6,7,7,stairs:stair_stonebrick,+x,true",
    "8,3,4,stairs:stair_stonebrick,+z,true", "9,3,4,stairs:stair_stonebrick,+z,true",
    "8,4,5,default:stonebrick,-,false", "9,4,5,default:stonebrick,-,false",
    "8,5,5,stairs:stair_stonebrick,+z,true", "9,5,5,stairs:stair_stonebrick,+z,true",
    "8,6,6,default:stonebrick,-,false", "9,6,6,default:stonebrick,-,false",
    "8,7,6,stairs:stair_stonebrick,+z,true", "9,7,6,stairs:stair_stonebrick,+z,true",
  ];
  assert.deepEqual(execution.stdout.trim().split("\n"), expected);
});
